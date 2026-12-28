resource "aws_iam_role" "role" {
  for_each           = toset(["execution", "api"])
  name               = "rowhouse-${each.key}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}
resource "aws_iam_role_policy_attachment" "pull" {
  role       = aws_iam_role.role["execution"].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "book" {
  role   = aws_iam_role.role["api"].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem"], Resource = local.cfg.arn }] })
}
resource "aws_ecs_cluster" "lab" { name = "rowhouse" }
resource "aws_cloudwatch_log_group" "logs" {
  for_each          = local.tiers
  name              = "/ecs/rowhouse/${each.key}"
  retention_in_days = 1
}
locals {
  common = { USER_POOL_ID = local.cfg.pool, CLIENT_ID = local.cfg.client }
  env = {
    ui  = merge(local.common, { API_HOST = aws_lb.lb["api"].dns_name, COGNITO_DOMAIN = local.cfg.domain })
    api = merge(local.common, { TABLE_NAME = local.cfg.table })
  }
}
resource "aws_ecs_task_definition" "task" {
  for_each                 = local.tiers
  family                   = "rowhouse-${each.key}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.role["execution"].arn
  task_role_arn            = each.key == "api" ? aws_iam_role.role["api"].arn : null
  container_definitions = jsonencode([{
    name             = each.key
    image            = "${local.cfg.repos[each.key]}:${var.tag}"
    essential        = true
    portMappings     = [{ containerPort = 8080, protocol = "tcp" }]
    environment      = [for k, v in local.env[each.key] : { name = k, value = v }]
    logConfiguration = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.logs[each.key].name, "awslogs-region" = "us-east-1", "awslogs-stream-prefix" = "lab" } }
  }])
}
resource "aws_ecs_service" "service" {
  for_each                          = local.tiers
  name                              = each.key
  cluster                           = aws_ecs_cluster.lab.id
  task_definition                   = aws_ecs_task_definition.task[each.key].arn
  desired_count                     = 2
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = 45
  network_configuration {
    subnets          = [for z in local.zones : aws_subnet.net["${each.key}${z}"].id]
    security_groups  = [aws_security_group.sg[each.key].id]
    assign_public_ip = false
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.tg[each.key].arn
    container_name   = each.key
    container_port   = 8080
  }
  depends_on = [aws_lb_listener.listen, aws_iam_role_policy_attachment.pull, aws_iam_role_policy.book, aws_vpc_security_group_egress_rule.https, aws_vpc_endpoint.ddb]
}
