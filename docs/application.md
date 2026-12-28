# Rowhouse — AWS seat reservation lab

## Local preview (Node 24)
From the project directory run `npm ci`, `npm run build`, `npm test`, then `node demo.mjs`. Visit http://127.0.0.1:3000 and switch between Alice and Bob. Refresh to see the other person's bookings. Restart to clear data. The loopback demo uses simulated identities and memory only.

## AWS handoff
Build from this directory with Docker Desktop in Linux mode.

```
docker build --platform linux/amd64 -f frontend.Dockerfile -t rowhouse-ui:lab .
docker build --platform linux/amd64 -f api.Dockerfile -t rowhouse-api:lab .
```

Push each image to its own ECR repository. Both tasks listen on TCP 8080 and answer GET /health. Set target groups to IP. Public ALB HTTPS → UI HTTP 8080 → internal ALB HTTP 8080 → API HTTP 8080. Use trusted lab data only. Target health checks report process health independently of DynamoDB.

* UI task environment: API_HOST (internal ALB DNS name without scheme or port), USER_POOL_ID, CLIENT_ID, COGNITO_DOMAIN (full https:// Cognito managed login origin without trailing slash). Use the standard Nginx entrypoint. Allow VPC DNS.
* API task environment: USER_POOL_ID, CLIENT_ID, TABLE_NAME, AWS_REGION=us-east-1. Leave LOCAL_DEMO unset. Give the API task role dynamodb:Query, dynamodb:GetItem and dynamodb:PutItem on the table. Allow outbound HTTPS for public signing keys. Use separate execution roles for image pulls and logs.
* DynamoDB string partition key event and string sort key seat. Start empty. The fixed events harbor and summit each offer A1 through F10. Retain the table between sessions. No seed job required.
* Cognito public user pool app client in us-east-1 with authorization code grant, openid scope, hosted domain, local user pool provider and two test accounts. Callback https://booking.aungkaungmon.tech/callback and logout https://booking.aungkaungmon.tech/ including trailing slash. Route all paths to Nginx. Restrict public access to the lab IP.
* GET /api/harbor returns occupied seats with confirmations only for the caller. GET /api/harbor/A1 retrieves an owned booking. POST /api/harbor/A1 with Idempotency-Key (UUID) reserves it. Use Authorization: Bearer followed by the Cognito access token. Retry with the same account, event, seat and key to recover the original confirmation. A competing booking returns 409. Use fresh seats for later drills.
* Monitor API JSON logs and X-Request-ID on responses. Keep tokens out of captures. If an internal ALB is rebuilt, redeploy the UI with its new hostname.

The application does not provision infrastructure. Keep Terraform and AWS exercises in the project plan.
