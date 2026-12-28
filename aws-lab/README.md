# Rowhouse AWS Lab: Step-by-Step Guide

This guide deploys the Rowhouse seat-reservation demo to AWS, runs a short concurrency and recovery exercise, and removes the temporary infrastructure afterward.

Use the same PowerShell window for the AWS CLI and Terraform commands unless a step explicitly opens another window.

## What will be created

The lab provisions:

- One VPC with six subnets across two Availability Zones
- Two Internet-facing or internal resources:
  - Public UI Application Load Balancer
  - Internal API Application Load Balancer
- Two Fargate ECS services
- Two UI tasks and two API tasks
- Two NAT gateways and one public Elastic IP per NAT gateway
- Amazon ECR repositories for the UI and API images
- A DynamoDB table named `rowhouse-bookings`
- A Cognito user pool named `rowhouse`
- A read-only lookup of the existing ACM certificate for `booking.aungkaungmon.tech`
- CloudWatch log groups, IAM roles, security groups, and route tables

The foundation resources are retained between demos. The timed session resources should be destroyed after every demo.

## Before you begin

### Requirements

Install and configure:

- Docker Desktop with Linux containers
- Terraform 1.14
- AWS CLI v2
- A PowerShell terminal
- Access to the DNS provider for `aungkaungmon.tech`
- A dedicated AWS sandbox account or identity

The AWS identity must be able to create and delete the lab resources and pass the ECS execution and task roles. Do not use the AWS account root identity.

### Safety rules

1. Use a sandbox AWS account.
2. Confirm your AWS account and region before every destructive action.
3. Keep `foundation/terraform.tfstate` and `session/terraform.tfstate` local and private.
4. Never commit Terraform state, saved plans, AWS credentials, access tokens, or passwords.
5. Use the intended DNS name exactly: `booking.aungkaungmon.tech`.
6. Stop a timed session at 40 minutes, even if earlier checks failed.
7. Do not leave NAT gateways, load balancers, ECS tasks, or Elastic IPs running overnight.

### Repository layout

Run all commands from the project directory unless a command explicitly changes directories:

```text
rowhouse/
|-- api.Dockerfile
|-- frontend.Dockerfile
|-- aws-lab/
|   |-- foundation/
|   |-- session/
|   `-- README.md
```

Do not move the `foundation` or `session` directories. The session configuration reads the foundation state from `aws-lab/foundation/terraform.tfstate`.

## Part 1: Preflight

### Step 1: Open Docker Desktop

Switch Docker Desktop to **Linux containers**. Then verify Docker:

```powershell
docker info
```

Stop if Docker is not running or if it is using Windows containers.

### Step 2: Verify AWS access

Set the region used by the lab:

```powershell
$env:AWS_REGION='us-east-1'
```

Confirm the AWS identity and account:

```powershell
aws sts get-caller-identity
$account = aws sts get-caller-identity --query Account --output text
$account
```

Verify that the account is the intended sandbox account. Do not continue if it is not.

### Step 3: Check costs and alarms

In AWS **Billing and Cost Management**:

1. Review recent and forecast charges for unrelated resources.
2. Create an actual spend alert at **$1**.
3. Create another actual spend alert at **$2**.
4. Create a **$3 monthly budget**.

Include storage and taxes in the budget. Billing alerts can be delayed, so do not rely on them for immediate teardown.

A typical hourly baseline for the running session is approximately:

- ECS Fargate tasks: `$0.0494`
- Application Load Balancers: `$0.045`
- NAT gateways: `$0.09`
- Public IPv4 addresses: `$0.02`

Additional charges may come from logs, traffic, LCU usage, image storage, and database requests. Partial hours can be rounded up.

### Step 4: Build the application images

From the project directory that contains `api.Dockerfile`, create a unique image tag and build both architectures for ECS:

```powershell
$tag = Get-Date -Format yyyyMMddHHmmss

docker build --platform linux/amd64 -f frontend.Dockerfile -t "rowhouse-ui:$tag" .
docker build --platform linux/amd64 -f api.Dockerfile -t "rowhouse-api:$tag" .
```

Stop if either build fails.

### Step 5: Initialize and validate Terraform

Change to the `aws-lab` directory:

```powershell
cd aws-lab
terraform -chdir=foundation init
terraform -chdir=session init
terraform -chdir=foundation validate
terraform -chdir=session validate
```

Both validation commands must report success before deployment continues.

## Part 2: Create the foundation

Run this section once before the rehearsal or first demo.

### Step 6: Review the foundation plan

```powershell
terraform -chdir=foundation plan
```

The plan should create only lab resources. Review the proposed resources, especially:

- ECR repositories
- DynamoDB table
- Cognito user pool
- Cognito app client
- Existing ACM certificate (read only)

The ECR repositories use `force_delete=true`. Do not store unrelated images in `rowhouse-ui` or `rowhouse-api`.

### Step 7: Apply the foundation

```powershell
terraform -chdir=foundation apply
```

Type `yes` only after verifying the plan.

This step creates billable storage only when image uploads begin.

### Step 8: Read the foundation outputs

```powershell

$c = terraform -chdir=foundation output -json config | ConvertFrom-Json
```

Save these values only in memory or in private shell variables. Do not write credentials or tokens to source control.

### Step 9: Verify your existing certificate

Terraform looks up the issued certificate in us-east-1. Keep the ACM validation CNAME for renewal. Only the separate booking CNAME changes when you rebuild the public ALB. Verify the certificate status:

```powershell
aws acm describe-certificate `
  --certificate-arn $c.cert `
  --query Certificate.Status `
  --output text
```

Continue only when the result is `ISSUED`.

### Step 10: Push both images to ECR

Authenticate Docker with ECR:

```powershell
$registry = "$account.dkr.ecr.us-east-1.amazonaws.com"
aws ecr get-login-password |
  docker login --username AWS --password-stdin $registry
```

Tag and push the UI and API images:

```powershell
foreach ($tier in 'ui','api') {
  $repo = $c.repos.$tier
  docker tag "rowhouse-$tier`:$tag" "${repo}:$tag"
  docker push "${repo}:$tag"
  if ($LASTEXITCODE -ne 0) {
    throw "Image push failed for $tier"
  }
}
```

Save the tag for the timed session:

```powershell
$tag | Set-Content image-tag.txt
```

Verify in the AWS console that each ECR repository contains the expected tag.

### Step 11: Create the Cognito test users

Open the Cognito user pool named `rowhouse`.

Create two users:

- Alice
- Bob

For each user:

1. Use a distinct temporary password.
2. Suppress invitation emails.
3. Open the application at `https://booking.aungkaungmon.tech/`.
4. At the managed Cognito login prompt, sign in with the temporary password.
5. Change the password as requested.

Keep all passwords private.

Then verify the Cognito app client named `rowhouse`:

- Authorization code grant is enabled.
- The `openid` scope is enabled.
- `https://booking.aungkaungmon.tech/callback` is an allowed callback URL.
- `https://booking.aungkaungmon.tech/` is an allowed sign-out URL.
- There is no app client secret.
- The Cognito provider is enabled.

## Part 3: Deploy the timed session

Complete this entire section once per live demo.

### Step 12: Start the 40-minute exercise


In PowerShell, set the image tag:

```powershell
$env:TF_VAR_tag = (Get-Content image-tag.txt).Trim()
```

Run the session plan from `aws-lab`:

```powershell
terraform -chdir=session plan
```

The plan should create or replace these key resources:

- Six subnets
- Two zonal NAT gateways
- Two load balancers
- Two ECS services
- Four desired tasks

Stop and correct the plan if it proposes unexpected resources or deletes foundation resources.

### Step 13: Set teardown reminders

Before applying, create two timers or alarms:

- 40 minutes
- 60 minutes

The 40-minute alarm is the normal cleanup deadline.

### Step 14: Apply the timed session

```powershell
terraform -chdir=session apply
```

Type `yes` only after reviewing the plan. Application creation can take several minutes.

### Step 15: Publish the booking DNS name

Read the public load balancer DNS name:

```powershell
terraform -chdir=session output -raw booking_cname
```

At the DNS provider, add or update the `booking` CNAME:

```text
Name: booking
Target: <output from the previous command>
```

Do not include `https://`, a path, or a port in the target. Use the shortest available TTL.

Verify DNS:

```powershell
Resolve-DnsName booking.aungkaungmon.tech
curl.exe https://booking.aungkaungmon.tech/health
```

The health endpoint should return HTTP 200 and `ok`.

### Step 16: Verify load balancers and ECS

In the EC2 console:

1. Open **Target Groups**.
2. Open `rowhouse-ui`.
3. Confirm two healthy IP targets.
4. Open `rowhouse-api`.
5. Confirm two healthy IP targets.

In the ECS console:

1. Open cluster `rowhouse`.
2. Open service `ui`.
3. Confirm the service has two running tasks in two Availability Zones.
4. Open service `api`.
5. Confirm the service has two running tasks in two Availability Zones.
6. Map each task ENI to the subnet shown in the VPC console.

Each ECS service should place one task in each of the two availability zones.

### Step 17: Verify network routing

In the VPC console:

1. Open the route table for each public subnet.
2. Confirm the default route points to the Internet gateway.
3. Open the route table for each private UI/API subnet.
4. Confirm the private subnets use the same-zone NAT gateway by default.
5. Open the API subnet route tables.
6. Confirm each route table includes the DynamoDB gateway endpoint prefix list.

Verify security:

- The public HTTPS listener accepts public IPv4 traffic on TCP 443.
- The UI tier accepts traffic only from the public tier.
- The API tier accepts traffic only from the UI tier.
- The API task role has access to the DynamoDB table.

## Part 4: Run the booking exercise

### Step 18: Log in as two users

Open two browser contexts:

- One normal window
- One private/incognito window

Sign in as Alice in the normal window and Bob in the private window.

Choose the same event and same free seat before either window submits.

### Step 19: Test concurrency and ownership

1. Submit Alice's reservation.
2. Submit Bob's reservation for the same event and seat immediately afterward.
3. Expect one success and one conflict.
4. Refresh both browser windows.
5. Confirm that only the successful account displays the confirmation.

The DynamoDB conditional write prevents the second account from replacing the first booking.

### Step 20: Replay an idempotent request

In browser developer tools:

1. Open **Network**.
2. Locate the successful reservation `POST` request.
3. Copy the original `Idempotency-Key`.
4. Replay or repeat the POST using the same event, seat, account token, and idempotency key.

The same request must return the original confirmation ID.

Never include the access token in screenshots or saved evidence.

### Step 21: Test authentication and persistence

Request the API directly without a bearer token:

```powershell
curl.exe -i https://booking.aungkaungmon.tech/api/harbor
```

This request should return `401`.

Then confirm:

- The DynamoDB table contains the winning booking item.
- CloudWatch log group `/ecs/rowhouse/api` contains the API JSON logs.
- The API and UI services remain healthy.

## Part 5: Run the recovery drill

### Step 22: Start a frontend availability probe

Open a second PowerShell window and run:

```powershell
1..120 | ForEach-Object {
  Get-Date -Format o
  curl.exe -s -o NUL -w "%{http_code} %{time_total}`n" `
    --max-time 3 https://booking.aungkaungmon.tech/
  Start-Sleep 1
}
```

Leave this running during the task-stop exercise.

### Step 23: Stop tasks in the same Availability Zone

In the ECS console:

1. Open cluster `rowhouse`.
2. Open service `ui`.
3. Stop one UI task.
4. Open service `api`.
5. Stop one API task from the same Availability Zone.

Do not stop tasks on purpose in both Availability Zones.

### Step 24: Observe replacement

Record:

- Failed requests in the probe
- Target health changes
- ECS service events
- Replacement task placement
- Time until the replacement tasks become healthy
- The time until the frontend probe succeeds again

While the replacement is running:

1. Refresh Alice's and Bob's seat maps.
2. Book another unused seat.
3. Retrieve the previous confirmation.
4. Confirm the new booking and previous confirmation remain in DynamoDB.

This exercise tests a task loss in one Availability Zone. It does not simulate a complete Availability Zone outage.

## Part 6: Teardown the timed session

### Step 25: Remove the booking DNS record

At the DNS provider, remove only the `booking` CNAME created in Step 15.

Keep the existing ACM validation record.

### Step 26: Preview and destroy the session

From `aws-lab`, run:

```powershell
terraform -chdir=session destroy
terraform -chdir=session state list
```

Review the plan and confirm destruction only after the resources are identified as session resources.

If deletion stalls:

1. Inspect AWS dependencies.
2. Finish deleting resources by name only when they belong to this lab.
3. Rerun `terraform -chdir=session destroy`.
4. Continue until Terraform reports a clean destroy.

Do not delete the Terraform state file.

### Step 27: Verify session cleanup

Check the AWS console for:

- No rowhouse ECS tasks
- No rowhouse load balancers
- No rowhouse NAT gateways
- No rowhouse Elastic IP allocations
- No lab associated network interfaces
- No rowhouse ECS services

Do not delete the `foundation` resources after this check.

Billing changes can appear after resources are removed. If teardown overruns the 40-minute deadline, finish cleanup immediately.

## Part 7: Remove the foundation

Complete this step only after the final demo.

### Step 28: Export sanitized evidence

Before destroying the foundation:

1. Export screenshots with all tokens and passwords removed.
2. Export relevant CloudWatch logs.
3. Save the successful and conflict test observations.
4. Save the DNS, target health, ECS replacement, and DynamoDB evidence.
5. Remove every saved token and credential.

### Step 29: Preview foundation destruction

```powershell
terraform -chdir=foundation plan -destroy
```

Review the plan carefully. Foundation destruction permanently removes:

- Cognito users and identities
- DynamoDB bookings
- ECR images
- Foundation resources

### Step 30: Destroy the foundation

```powershell
terraform -chdir=foundation destroy
```

Confirm only after the reviewed plan contains no unrelated resources.

Afterward:

1. Keep the existing certificate and its validation CNAME.
2. Verify AWS billing and cost reports.
3. Remove lab-only spend alerts and the lab-only budget.
4. Keep Terraform state files private if the lab may be recreated later.

## Troubleshooting

### ECS image pull fails

Check:

- The task stopped reason
- The ECS execution role
- The ECR repository URL
- The exact image tag
- HTTPS egress
- Private subnet routes and NAT gateways

### Target is unhealthy

Check:

- Target type is `ip`
- Container port is `8080`
- Health path is `/health`
- The target security group receives traffic from the intended tier
- ECS task IPs are in the expected subnet

### UI returns 502

Check:

- `API_HOST` in the UI task environment
- `API_HOST` contains the internal ALB DNS name with no scheme or port
- Internal API target tasks are healthy
- UI container configuration contains no stale internal ALB hostname

### API returns 401

Check:

- Cognito pool ID
- App client ID
- `openid` scope
- Token type and expiration
- Whether the browser signed out and back in
- Whether the request uses `Authorization: Bearer <access-token>`

### API returns 503

Check API logs and:

- DynamoDB table name
- Task role permissions
- DynamoDB partition key `event`
- DynamoDB sort key `seat`
- Gateway endpoint routing

A successful `/health` response checks only process health; it does not verify DynamoDB access.

### DNS times out

Check:

- The public ALB allows TCP 443 from 0.0.0.0/0
- The CNAME target is the public UI ALB DNS name
- The ACM certificate is `ISSUED`
- The public ALB is listening on HTTPS port 443
- The DNS record has propagated

Always start scheduled teardown even if DNS troubleshooting is incomplete.

