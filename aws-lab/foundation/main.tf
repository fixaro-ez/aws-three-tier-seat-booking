terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}
provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = { Project = "rowhouse" }
  }
}

data "aws_caller_identity" "me" {}
resource "aws_ecr_repository" "repo" {
  for_each     = toset(["ui", "api"])
  name         = "rowhouse-${each.key}"
  force_delete = true
}
resource "aws_dynamodb_table" "book" {
  name         = "rowhouse-bookings"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "event"
  range_key    = "seat"
  attribute {
    name = "event"
    type = "S"
  }
  attribute {
    name = "seat"
    type = "S"
  }
}
resource "aws_cognito_user_pool" "pool" {
  name = "rowhouse"
  admin_create_user_config {
    allow_admin_create_user_only = true
  }
}
resource "aws_cognito_user_pool_domain" "login" {
  domain       = "rowhouse-${data.aws_caller_identity.me.account_id}"
  user_pool_id = aws_cognito_user_pool.pool.id
}
resource "aws_cognito_user_pool_client" "browser" {
  name                                 = "rowhouse"
  user_pool_id                         = aws_cognito_user_pool.pool.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = ["https://booking.aungkaungmon.tech/callback"]
  logout_urls                          = ["https://booking.aungkaungmon.tech/"]
}
data "aws_acm_certificate" "tls" {
  domain   = "booking.aungkaungmon.tech"
  statuses = ["ISSUED"]
}
output "config" {
  value = {
    pool   = aws_cognito_user_pool.pool.id
    client = aws_cognito_user_pool_client.browser.id
    domain = "https://${aws_cognito_user_pool_domain.login.domain}.auth.us-east-1.amazoncognito.com"
    cert   = data.aws_acm_certificate.tls.arn
    table  = aws_dynamodb_table.book.name
    arn    = aws_dynamodb_table.book.arn
    repos  = { for k, v in aws_ecr_repository.repo : k => v.repository_url }
  }
}
