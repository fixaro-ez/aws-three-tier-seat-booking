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

variable "tag" { type = string }
data "terraform_remote_state" "base" {
  backend = "local"
  config  = { path = "../foundation/terraform.tfstate" }
}
data "aws_availability_zones" "zones" { state = "available" }
locals {
  cfg     = data.terraform_remote_state.base.outputs.config
  tiers   = toset(["ui", "api"])
  zones   = toset(["0", "1"])
  subnets = { for i, k in ["public0", "public1", "ui0", "ui1", "api0", "api1"] : k => i }
}
resource "aws_vpc" "lab" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true
}
resource "aws_subnet" "net" {
  for_each          = local.subnets
  vpc_id            = aws_vpc.lab.id
  availability_zone = data.aws_availability_zones.zones.names[each.value % 2]
  cidr_block        = cidrsubnet(aws_vpc.lab.cidr_block, 8, each.value)
  tags              = { Name = "rowhouse-${each.key}" }
}
resource "aws_internet_gateway" "ig" { vpc_id = aws_vpc.lab.id }
resource "aws_eip" "nat" {
  for_each = local.zones
  domain   = "vpc"
}
resource "aws_nat_gateway" "nat" {
  for_each      = local.zones
  allocation_id = aws_eip.nat[each.key].id
  subnet_id     = aws_subnet.net["public${each.key}"].id
  depends_on    = [aws_internet_gateway.ig]
}
resource "aws_route_table" "rt" {
  for_each = local.subnets
  vpc_id   = aws_vpc.lab.id
}
resource "aws_route_table_association" "link" {
  for_each       = local.subnets
  subnet_id      = aws_subnet.net[each.key].id
  route_table_id = aws_route_table.rt[each.key].id
}
resource "aws_route" "default" {
  for_each               = local.subnets
  route_table_id         = aws_route_table.rt[each.key].id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = each.value < 2 ? aws_internet_gateway.ig.id : null
  nat_gateway_id         = each.value >= 2 ? aws_nat_gateway.nat[tostring(each.value % 2)].id : null
}
resource "aws_vpc_endpoint" "ddb" {
  vpc_id          = aws_vpc.lab.id
  service_name    = "com.amazonaws.us-east-1.dynamodb"
  route_table_ids = [for z in local.zones : aws_route_table.rt["api${z}"].id]
}
resource "aws_security_group" "sg" {
  for_each = toset(["public", "ui", "inside", "api"])
  vpc_id   = aws_vpc.lab.id
  name     = "rowhouse-${each.key}"
}
resource "aws_vpc_security_group_ingress_rule" "entry" {
  security_group_id = aws_security_group.sg["public"].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
resource "aws_vpc_security_group_ingress_rule" "chain" {
  for_each                     = { ui = "public", inside = "ui", api = "inside" }
  security_group_id            = aws_security_group.sg[each.key].id
  referenced_security_group_id = aws_security_group.sg[each.value].id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
}
resource "aws_vpc_security_group_egress_rule" "chain" {
  for_each                     = { public = "ui", ui = "inside", inside = "api" }
  security_group_id            = aws_security_group.sg[each.key].id
  referenced_security_group_id = aws_security_group.sg[each.value].id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
}
resource "aws_vpc_security_group_egress_rule" "https" {
  for_each          = local.tiers
  security_group_id = aws_security_group.sg[each.key].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}
resource "aws_lb" "lb" {
  for_each        = local.tiers
  name            = "rowhouse-${each.key}"
  internal        = each.key == "api"
  security_groups = [aws_security_group.sg[each.key == "api" ? "inside" : "public"].id]
  subnets         = [for z in local.zones : aws_subnet.net["${each.key == "ui" ? "public" : "api"}${z}"].id]
  depends_on      = [aws_route_table_association.link, aws_route.default]
}
resource "aws_lb_target_group" "tg" {
  for_each             = local.tiers
  name                 = "rowhouse-${each.key}"
  port                 = 8080
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.lab.id
  deregistration_delay = 10
  health_check {
    path                = "/health"
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
}
resource "aws_lb_listener" "listen" {
  for_each          = local.tiers
  load_balancer_arn = aws_lb.lb[each.key].arn
  port              = each.key == "ui" ? 443 : 8080
  protocol          = each.key == "ui" ? "HTTPS" : "HTTP"
  certificate_arn   = each.key == "ui" ? local.cfg.cert : null
  ssl_policy        = each.key == "ui" ? "ELBSecurityPolicy-TLS13-1-2-2021-06" : null
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.tg[each.key].arn
  }
}
output "booking_cname" { value = aws_lb.lb["ui"].dns_name }
