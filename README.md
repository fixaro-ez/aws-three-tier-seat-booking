# Rowhouse | Three-tier seat booking on AWS

Two people choose the last seat. Who gets the booking, and what happens if the winning request loses its response? Rowhouse uses a conditional DynamoDB write and a retry key to resolve both cases.

**[Try the browser demo](https://fixaro-ez.github.io/aws-three-tier-seat-booking/)** · [Open the architecture diagram](docs/architecture.png) · [Explore Terraform](aws-lab/session/main.tf)

The AWS stack runs during scheduled demonstrations to limit hourly charges. The browser demo uses the same seat map with simulated accounts and temporary data in one tab. Download [index.html](docs/index.html) using GitHub’s **Download raw file** button and open it locally for an offline presentation.

## Try it in 30 seconds

1. As Alice, select A1 and reserve it. Note the confirmation.
2. Switch to Bob. A1 is occupied and Alice’s confirmation is hidden. Reserve A2.
3. Switch back to Alice. Her confirmation is visible again. Use Reset to clear the browser demo.

## Architecture

![Two Availability Zones with public and internal load balancers, private Fargate tasks, and DynamoDB access via a gateway endpoint](docs/architecture.png)

| Tier | Request path | Design decision |
|---|---|---|
| Presentation | HTTPS → public ALB → Nginx | ACM terminates TLS at the ALB. Only the public listener accepts internet traffic. |
| Application | Nginx → internal ALB → Node.js | The API verifies Cognito access tokens and derives ownership from the token subject. |
| Data | API → DynamoDB gateway endpoint | A conditional write on event and seat prevents duplicate reservations across tasks. |

The two ECS services each request two Fargate tasks across two Availability Zones. Each private subnet uses its zone’s NAT gateway for outbound internet access. The API subnets have a more specific route for DynamoDB. The two public ALB icons represent nodes of one load balancer. The same applies to the internal ALB.

## Run the Node API locally

With Node.js 24, run these commands from the repository root.

~~~sh
npm ci
npm run build
npm test
node demo.mjs
~~~

Open http://127.0.0.1:3000. For competing requests, open two tabs, choose different users and select the same free seat before submitting. One request should return 200 and the other 409. Restart the process to clear local data. Run `node preview.mjs` after UI changes to regenerate the standalone page.

## AWS demonstration

- [Foundation](aws-lab/foundation/main.tf) keeps private ECR repositories, Cognito and DynamoDB between runs and looks up an existing ACM certificate.
- [Session networking](aws-lab/session/main.tf) creates six subnets, two NAT gateways, security groups, load balancers and a DynamoDB endpoint.
- [ECS configuration](aws-lab/session/ecs.tf) defines task roles, execution permissions, log groups and desired counts.
- [Booking API](server.mjs) checks identity, handles conditional writes and returns the original confirmation on matching retries.

Before deploying in another account, replace the booking hostname in the foundation configuration with your own hostname and obtain an issued ACM certificate in us-east-1. Use a unique project name if resources already exist. Follow the [deployment guide](aws-lab/README.md) with your own DNS settings. Local Terraform state stays on the operator’s machine.

During the recovery drill, stop one UI task and one API task in the same zone. Track target health, failed requests and time to replacement. Verify the original booking survives. This tests loss of tasks while the zone’s network stays online.

**Cost control:** Remove the temporary booking CNAME and destroy the session after each demo. NAT gateways and load balancers accrue charges even with idle tasks. Keep the ACM validation record for renewal.

