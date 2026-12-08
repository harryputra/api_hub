-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "org_type" VARCHAR(24) NOT NULL,
    "parent_id" UUID,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "keycloak_sub" VARCHAR(64),
    "email" VARCHAR(255) NOT NULL,
    "display_name" VARCHAR(160) NOT NULL,
    "organization_id" UUID,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" VARCHAR(32) NOT NULL,
    "scope_type" VARCHAR(16) NOT NULL DEFAULT 'global',
    "scope_id" UUID,
    "decree_ref" VARCHAR(120),
    "valid_from" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "purpose" TEXT NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_memberships" (
    "application_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "app_role" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_memberships_pkey" PRIMARY KEY ("application_id","user_id")
);

-- CreateTable
CREATE TABLE "app_environments" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "environment" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_environments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_clients" (
    "id" UUID NOT NULL,
    "app_environment_id" UUID NOT NULL,
    "keycloak_client_id" VARCHAR(120) NOT NULL,
    "keycloak_internal_id" VARCHAR(64),
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "secret_fingerprint" VARCHAR(16),
    "secret_revealed_at" TIMESTAMPTZ(3),
    "rotation_ends_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "policy_generation" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_classifications" (
    "code" VARCHAR(16) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "rank" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_classifications_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "api_domains" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_products" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "classification_code" VARCHAR(16) NOT NULL,
    "lifecycle_status" VARCHAR(16) NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_versions" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "version" VARCHAR(8) NOT NULL,
    "openapi_path" VARCHAR(255) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'draft',
    "sunset_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_resources" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "contract_version" VARCHAR(32) NOT NULL,
    "contract_approved_by" UUID,
    "contract_approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_fields" (
    "id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "data_type" VARCHAR(24) NOT NULL,
    "classification_code" VARCHAR(16) NOT NULL,
    "is_personal_data" BOOLEAN NOT NULL DEFAULT false,
    "is_identifier" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "constraint_attributes" (
    "id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "attribute" VARCHAR(64) NOT NULL,
    "data_type" VARCHAR(24) NOT NULL,
    "operators" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "constraint_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_endpoints" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "path_template" VARCHAR(255) NOT NULL,
    "operation_id" VARCHAR(64) NOT NULL,
    "max_page_size" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_scopes" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "code" VARCHAR(96) NOT NULL,
    "risk_level" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "endpoint_scopes" (
    "endpoint_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "endpoint_scopes_pkey" PRIMARY KEY ("endpoint_id","scope_id")
);

-- CreateTable
CREATE TABLE "policy_versions" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "document_ref" VARCHAR(255) NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_requests" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "app_environment_id" UUID NOT NULL,
    "request_type" VARCHAR(16) NOT NULL,
    "previous_request_id" UUID,
    "renews_grant_id" UUID,
    "status" VARCHAR(24) NOT NULL DEFAULT 'draft',
    "purpose" TEXT NOT NULL,
    "local_retention" TEXT,
    "expected_rpm" INTEGER,
    "requested_until" TIMESTAMPTZ(3),
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "review_round" SMALLINT NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_items" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_item_scopes" (
    "item_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_item_scopes_pkey" PRIMARY KEY ("item_id","scope_id")
);

-- CreateTable
CREATE TABLE "request_item_fields" (
    "item_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_item_fields_pkey" PRIMARY KEY ("item_id","field_id")
);

-- CreateTable
CREATE TABLE "request_item_constraints" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "operator" VARCHAR(8) NOT NULL,
    "operand" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_item_constraints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "review_round" SMALLINT NOT NULL,
    "step_type" VARCHAR(16) NOT NULL,
    "domain_id" UUID,
    "decision" VARCHAR(24) NOT NULL DEFAULT 'pending',
    "decided_by" UUID,
    "policy_version_id" UUID,
    "comment" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_grants" (
    "id" UUID NOT NULL,
    "access_request_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "app_environment_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_until" TIMESTAMPTZ(3) NOT NULL,
    "policy_version_id" UUID NOT NULL,
    "status_reason" VARCHAR(500),
    "status_changed_by" UUID,
    "status_changed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grant_scopes" (
    "grant_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grant_scopes_pkey" PRIMARY KEY ("grant_id","scope_id")
);

-- CreateTable
CREATE TABLE "grant_field_entitlements" (
    "grant_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grant_field_entitlements_pkey" PRIMARY KEY ("grant_id","field_id")
);

-- CreateTable
CREATE TABLE "grant_data_constraints" (
    "id" UUID NOT NULL,
    "grant_id" UUID NOT NULL,
    "attribute_id" UUID NOT NULL,
    "operator" VARCHAR(8) NOT NULL,
    "operand" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grant_data_constraints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" BIGSERIAL NOT NULL,
    "aggregate_type" VARCHAR(32) NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    "dead_at" TIMESTAMPTZ(3),
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" VARCHAR(1000),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_type" VARCHAR(16) NOT NULL,
    "actor_id" VARCHAR(64) NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(32),
    "target_id" VARCHAR(64),
    "outcome" VARCHAR(16) NOT NULL,
    "reason" VARCHAR(500),
    "request_id" VARCHAR(128),
    "source_ip" INET,
    "metadata" JSONB,
    "prev_hash" BYTEA NOT NULL,
    "hash" BYTEA NOT NULL,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_code_key" ON "organizations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_keycloak_sub_key" ON "users"("keycloak_sub");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_roles_user" ON "user_roles"("user_id");

-- CreateIndex
CREATE INDEX "idx_roles_scope" ON "user_roles"("role", "scope_id");

-- CreateIndex
CREATE UNIQUE INDEX "applications_slug_key" ON "applications"("slug");

-- CreateIndex
CREATE INDEX "idx_members_user" ON "app_memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "app_environments_application_id_environment_key" ON "app_environments"("application_id", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_clients_keycloak_client_id_key" ON "oauth_clients"("keycloak_client_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_clients_live" ON "oauth_clients"("app_environment_id") WHERE (status <> 'revoked');

-- CreateIndex
CREATE UNIQUE INDEX "data_classifications_rank_key" ON "data_classifications"("rank");

-- CreateIndex
CREATE UNIQUE INDEX "api_domains_code_key" ON "api_domains"("code");

-- CreateIndex
CREATE UNIQUE INDEX "api_products_code_key" ON "api_products"("code");

-- CreateIndex
CREATE UNIQUE INDEX "api_versions_product_id_version_key" ON "api_versions"("product_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "api_resources_code_key" ON "api_resources"("code");

-- CreateIndex
CREATE UNIQUE INDEX "api_fields_resource_id_name_key" ON "api_fields"("resource_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "constraint_attributes_resource_id_attribute_key" ON "constraint_attributes"("resource_id", "attribute");

-- CreateIndex
CREATE UNIQUE INDEX "api_endpoints_operation_id_key" ON "api_endpoints"("operation_id");

-- CreateIndex
CREATE UNIQUE INDEX "api_endpoints_method_path_template_key" ON "api_endpoints"("method", "path_template");

-- CreateIndex
CREATE UNIQUE INDEX "api_scopes_code_key" ON "api_scopes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "policy_versions_code_key" ON "policy_versions"("code");

-- CreateIndex
CREATE INDEX "idx_requests_status" ON "access_requests"("status", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "request_items_request_id_product_id_key" ON "request_items"("request_id", "product_id");

-- CreateIndex
CREATE INDEX "idx_steps_pending" ON "approval_steps"("domain_id") WHERE (decision = 'pending');

-- CreateIndex
CREATE INDEX "idx_grants_app" ON "access_grants"("application_id", "status");

-- CreateIndex
CREATE INDEX "idx_grants_expiry" ON "access_grants"("valid_until") WHERE (status = 'active');

-- CreateIndex
CREATE UNIQUE INDEX "uq_grants_active" ON "access_grants"("app_environment_id", "product_id") WHERE (status = 'active');

-- CreateIndex
CREATE INDEX "idx_outbox_due" ON "outbox_events"("next_attempt_at") WHERE (published_at IS NULL AND dead_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_hash_key" ON "audit_events"("hash");

-- CreateIndex
CREATE INDEX "idx_audit_time" ON "audit_events"("occurred_at");

-- CreateIndex
CREATE INDEX "idx_audit_target" ON "audit_events"("target_type", "target_id", "occurred_at");

-- CreateIndex
CREATE INDEX "idx_audit_actor" ON "audit_events"("actor_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_memberships" ADD CONSTRAINT "app_memberships_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_memberships" ADD CONSTRAINT "app_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_environments" ADD CONSTRAINT "app_environments_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_clients" ADD CONSTRAINT "oauth_clients_app_environment_id_fkey" FOREIGN KEY ("app_environment_id") REFERENCES "app_environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_products" ADD CONSTRAINT "api_products_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "api_domains"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_products" ADD CONSTRAINT "api_products_classification_code_fkey" FOREIGN KEY ("classification_code") REFERENCES "data_classifications"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_versions" ADD CONSTRAINT "api_versions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "api_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_resources" ADD CONSTRAINT "api_resources_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "api_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_resources" ADD CONSTRAINT "api_resources_contract_approved_by_fkey" FOREIGN KEY ("contract_approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_fields" ADD CONSTRAINT "api_fields_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "api_resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_fields" ADD CONSTRAINT "api_fields_classification_code_fkey" FOREIGN KEY ("classification_code") REFERENCES "data_classifications"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "constraint_attributes" ADD CONSTRAINT "constraint_attributes_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "api_resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_endpoints" ADD CONSTRAINT "api_endpoints_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "api_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_endpoints" ADD CONSTRAINT "api_endpoints_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "api_resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_scopes" ADD CONSTRAINT "api_scopes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "api_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "endpoint_scopes" ADD CONSTRAINT "endpoint_scopes_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "api_endpoints"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "endpoint_scopes" ADD CONSTRAINT "endpoint_scopes_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "api_scopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_app_environment_id_fkey" FOREIGN KEY ("app_environment_id") REFERENCES "app_environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_previous_request_id_fkey" FOREIGN KEY ("previous_request_id") REFERENCES "access_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_renews_grant_id_fkey" FOREIGN KEY ("renews_grant_id") REFERENCES "access_grants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_items" ADD CONSTRAINT "request_items_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "access_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_items" ADD CONSTRAINT "request_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "api_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_scopes" ADD CONSTRAINT "request_item_scopes_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "request_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_scopes" ADD CONSTRAINT "request_item_scopes_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "api_scopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_fields" ADD CONSTRAINT "request_item_fields_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "request_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_fields" ADD CONSTRAINT "request_item_fields_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "api_fields"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_constraints" ADD CONSTRAINT "request_item_constraints_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "request_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_item_constraints" ADD CONSTRAINT "request_item_constraints_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "constraint_attributes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "access_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "api_domains"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_policy_version_id_fkey" FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_access_request_id_fkey" FOREIGN KEY ("access_request_id") REFERENCES "access_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_app_environment_id_fkey" FOREIGN KEY ("app_environment_id") REFERENCES "app_environments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "api_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_policy_version_id_fkey" FOREIGN KEY ("policy_version_id") REFERENCES "policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_status_changed_by_fkey" FOREIGN KEY ("status_changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_scopes" ADD CONSTRAINT "grant_scopes_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "access_grants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_scopes" ADD CONSTRAINT "grant_scopes_scope_id_fkey" FOREIGN KEY ("scope_id") REFERENCES "api_scopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_field_entitlements" ADD CONSTRAINT "grant_field_entitlements_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "access_grants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_field_entitlements" ADD CONSTRAINT "grant_field_entitlements_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "api_fields"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_data_constraints" ADD CONSTRAINT "grant_data_constraints_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "access_grants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grant_data_constraints" ADD CONSTRAINT "grant_data_constraints_attribute_id_fkey" FOREIGN KEY ("attribute_id") REFERENCES "constraint_attributes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =============================================================================
-- SQL kustom (SDD §6.4, spike RT-05): objek yang tidak dapat diungkapkan skema Prisma.
-- Prisma Migrate tidak membandingkan CHECK, fungsi, trigger, maupun hak role, sehingga objek di
-- bawah tidak memicu drift pada `prisma migrate diff`/`migrate dev`.
-- =============================================================================

-- CHECK nilai enum (VARCHAR + CHECK, bukan tipe enum PostgreSQL) dan aturan baris.
ALTER TABLE "organizations"
  ADD CONSTRAINT "ck_organizations_org_type" CHECK ("org_type" IN ('institution', 'department', 'study_program', 'unit')),
  ADD CONSTRAINT "ck_organizations_status" CHECK ("status" IN ('active', 'inactive')),
  ADD CONSTRAINT "ck_organizations_code" CHECK ("code" ~ '^[A-Z0-9_-]{2,32}$'),
  ADD CONSTRAINT "ck_organizations_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

ALTER TABLE "users"
  ADD CONSTRAINT "ck_users_status" CHECK ("status" IN ('active', 'disabled')),
  ADD CONSTRAINT "ck_users_email_lower" CHECK ("email" = lower("email"));

ALTER TABLE "user_roles"
  ADD CONSTRAINT "ck_user_roles_role" CHECK ("role" IN ('platform_admin', 'operator', 'data_owner', 'auditor', 'executive_viewer')),
  ADD CONSTRAINT "ck_user_roles_scope" CHECK (("scope_type" = 'global' AND "scope_id" IS NULL) OR ("scope_type" = 'domain' AND "scope_id" IS NOT NULL)),
  ADD CONSTRAINT "ck_user_roles_data_owner_domain" CHECK ("role" <> 'data_owner' OR "scope_type" = 'domain'),
  ADD CONSTRAINT "ck_user_roles_validity" CHECK ("valid_until" IS NULL OR "valid_until" > "valid_from");

ALTER TABLE "applications"
  ADD CONSTRAINT "ck_applications_status" CHECK ("status" IN ('active', 'suspended', 'archived')),
  ADD CONSTRAINT "ck_applications_slug" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,98}[a-z0-9]$'),
  ADD CONSTRAINT "ck_applications_purpose_length" CHECK (char_length("purpose") <= 2000);

ALTER TABLE "app_memberships"
  ADD CONSTRAINT "ck_app_memberships_role" CHECK ("app_role" IN ('owner', 'developer')),
  ADD CONSTRAINT "ck_app_memberships_status" CHECK ("status" IN ('active', 'removed'));

ALTER TABLE "app_environments"
  ADD CONSTRAINT "ck_app_environments_environment" CHECK ("environment" IN ('sandbox', 'production')),
  ADD CONSTRAINT "ck_app_environments_status" CHECK ("status" IN ('active', 'disabled'));

ALTER TABLE "oauth_clients"
  ADD CONSTRAINT "ck_oauth_clients_status" CHECK ("status" IN ('active', 'rotating', 'disabled', 'revoked')),
  ADD CONSTRAINT "ck_oauth_clients_fingerprint" CHECK ("secret_fingerprint" IS NULL OR "secret_fingerprint" ~ '^[0-9a-f]{16}$'),
  ADD CONSTRAINT "ck_oauth_clients_generation" CHECK ("policy_generation" >= 0);

ALTER TABLE "api_products"
  ADD CONSTRAINT "ck_api_products_lifecycle" CHECK ("lifecycle_status" IN ('draft', 'published', 'deprecated', 'retired'));

ALTER TABLE "api_versions"
  ADD CONSTRAINT "ck_api_versions_status" CHECK ("status" IN ('draft', 'published', 'deprecated', 'retired'));

ALTER TABLE "api_fields"
  ADD CONSTRAINT "ck_api_fields_data_type" CHECK ("data_type" IN ('string', 'integer', 'datetime', 'enum', 'string[]', 'object[]'));

ALTER TABLE "constraint_attributes"
  ADD CONSTRAINT "ck_constraint_attributes_data_type" CHECK ("data_type" IN ('string', 'integer', 'string[]')),
  ADD CONSTRAINT "ck_constraint_attributes_operators" CHECK (cardinality("operators") > 0 AND "operators" <@ ARRAY['eq', 'in', 'gte', 'lte']::text[]);

ALTER TABLE "api_endpoints"
  ADD CONSTRAINT "ck_api_endpoints_method" CHECK ("method" IN ('GET')),
  ADD CONSTRAINT "ck_api_endpoints_page_size" CHECK ("max_page_size" BETWEEN 1 AND 1000);

ALTER TABLE "api_scopes"
  ADD CONSTRAINT "ck_api_scopes_risk" CHECK ("risk_level" IN ('low', 'medium', 'high'));

ALTER TABLE "access_requests"
  ADD CONSTRAINT "ck_access_requests_type" CHECK ("request_type" IN ('new', 'change', 'renewal', 'bootstrap')),
  ADD CONSTRAINT "ck_access_requests_status" CHECK ("status" IN ('draft', 'submitted', 'under_review', 'needs_revision', 'approved', 'rejected', 'cancelled')),
  ADD CONSTRAINT "ck_access_requests_purpose_length" CHECK (char_length("purpose") <= 2000),
  ADD CONSTRAINT "ck_access_requests_retention_length" CHECK ("local_retention" IS NULL OR char_length("local_retention") <= 2000),
  ADD CONSTRAINT "ck_access_requests_rpm" CHECK ("expected_rpm" IS NULL OR "expected_rpm" > 0),
  ADD CONSTRAINT "ck_access_requests_round" CHECK ("review_round" >= 1),
  ADD CONSTRAINT "ck_access_requests_renewal" CHECK ("request_type" <> 'renewal' OR "renews_grant_id" IS NOT NULL);

ALTER TABLE "request_item_constraints"
  ADD CONSTRAINT "ck_request_item_constraints_operator" CHECK ("operator" IN ('eq', 'in', 'gte', 'lte'));

ALTER TABLE "approval_steps"
  ADD CONSTRAINT "ck_approval_steps_type" CHECK ("step_type" IN ('completeness', 'data_owner', 'bootstrap')),
  ADD CONSTRAINT "ck_approval_steps_decision" CHECK ("decision" IN ('pending', 'approved', 'rejected', 'revision_requested', 'superseded')),
  ADD CONSTRAINT "ck_approval_steps_domain" CHECK (("step_type" = 'data_owner') = ("domain_id" IS NOT NULL)),
  ADD CONSTRAINT "ck_approval_steps_comment_length" CHECK ("comment" IS NULL OR char_length("comment") <= 2000),
  ADD CONSTRAINT "ck_approval_steps_decided" CHECK ("decision" IN ('pending', 'superseded') OR ("decided_by" IS NOT NULL AND "decided_at" IS NOT NULL));

ALTER TABLE "access_grants"
  ADD CONSTRAINT "ck_access_grants_status" CHECK ("status" IN ('pending_provisioning', 'active', 'provisioning_failed', 'suspended', 'expired', 'revoked')),
  ADD CONSTRAINT "ck_access_grants_validity" CHECK ("valid_until" > "valid_from"),
  ADD CONSTRAINT "ck_access_grants_reason" CHECK ("status" NOT IN ('suspended', 'revoked') OR "status_reason" IS NOT NULL);

ALTER TABLE "grant_data_constraints"
  ADD CONSTRAINT "ck_grant_data_constraints_operator" CHECK ("operator" IN ('eq', 'in', 'gte', 'lte'));

ALTER TABLE "outbox_events"
  ADD CONSTRAINT "ck_outbox_events_attempts" CHECK ("attempts" >= 0);

ALTER TABLE "audit_events"
  ADD CONSTRAINT "ck_audit_events_actor_type" CHECK ("actor_type" IN ('user', 'system', 'client')),
  ADD CONSTRAINT "ck_audit_events_outcome" CHECK ("outcome" IN ('success', 'denied', 'failure')),
  ADD CONSTRAINT "ck_audit_events_metadata_size" CHECK ("metadata" IS NULL OR octet_length("metadata"::text) <= 8192),
  ADD CONSTRAINT "ck_audit_events_hash_length" CHECK (octet_length("prev_hash") = 32 AND octet_length("hash") = 32);

-- -----------------------------------------------------------------------------
-- Rantai hash audit (TBL-31, SDD §8.5).
-- hash = SHA-256(prev_hash || representasi kanonik baris). Representasi kanonik berupa larik
-- JSON agar NULL dan pemisah tidak ambigu; waktu selalu diformat UTC agar tidak bergantung
-- pada TimeZone sesi. Baris pertama memakai prev_hash 32 byte nol.
-- -----------------------------------------------------------------------------
CREATE FUNCTION "apihub_audit_canonical"(e "audit_events") RETURNS bytea
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT convert_to(
    jsonb_build_array(
      e.id,
      to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      e.actor_type,
      e.actor_id,
      e.action,
      e.target_type,
      e.target_id,
      e.outcome,
      e.reason,
      e.request_id,
      e.source_ip::text,
      e.metadata
    )::text,
    'UTF8'
  )
$$;

CREATE FUNCTION "apihub_audit_chain"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  last_hash bytea;
BEGIN
  -- Satu penulis rantai pada satu waktu; kunci transaksi dilepas saat commit atau rollback.
  PERFORM pg_advisory_xact_lock(7262001);
  -- id diambil ulang di bawah kunci sehingga urutan id sama dengan urutan rantai walaupun
  -- dua transaksi mengambil nilai bawaan sequence dengan urutan berbeda dari urutan kunci.
  NEW.id := nextval(pg_get_serial_sequence('public.audit_events', 'id'));
  SELECT a.hash INTO last_hash FROM audit_events a ORDER BY a.id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, decode(repeat('00', 32), 'hex'));
  NEW.hash := sha256(NEW.prev_hash || apihub_audit_canonical(NEW));
  RETURN NEW;
END
$$;

-- Pertahanan berlapis di samping hak role: baris audit tidak dapat diubah, dihapus, atau
-- dikosongkan walaupun oleh pemilik tabel, kecuali trigger dinonaktifkan secara sengaja.
CREATE FUNCTION "apihub_audit_immutable"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events bersifat tambah-saja; % ditolak', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER "audit_events_chain"
  BEFORE INSERT ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "apihub_audit_chain"();

CREATE TRIGGER "audit_events_no_change"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "apihub_audit_immutable"();

CREATE TRIGGER "audit_events_no_truncate"
  BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "apihub_audit_immutable"();

-- -----------------------------------------------------------------------------
-- Hak role layanan (SDD §6.4). Role dibuat infrastruktur (init PostgreSQL) sebelum migrasi;
-- migrasi hanya memberi hak. Role yang belum ada dilewati dengan WARNING agar terlihat di log.
-- Tabel baru di migrasi berikutnya wajib diberi hak tulis secara eksplisit; hak bawaan hanya
-- SELECT pada tabel dan USAGE pada sequence.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  control_plane_tables CONSTANT text := '"organizations", "users", "user_roles", "applications", '
    '"app_memberships", "app_environments", "oauth_clients", "data_classifications", "api_domains", '
    '"api_products", "api_versions", "api_resources", "api_fields", "constraint_attributes", '
    '"api_endpoints", "api_scopes", "endpoint_scopes", "policy_versions", "access_requests", '
    '"request_items", "request_item_scopes", "request_item_fields", "request_item_constraints", '
    '"approval_steps", "access_grants", "grant_scopes", "grant_field_entitlements", '
    '"grant_data_constraints"';
  service_role text;
BEGIN
  FOREACH service_role IN ARRAY ARRAY['apihub_mgmt', 'apihub_worker'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = service_role) THEN
      RAISE WARNING 'Role % belum ada; hak tidak diberikan. Buat role sebelum migrasi.', service_role;
      CONTINUE;
    END IF;
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', service_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %s TO %I', control_plane_tables, service_role);
    -- Audit tambah-saja: tanpa UPDATE, DELETE, maupun TRUNCATE.
    EXECUTE format('GRANT SELECT, INSERT ON "audit_events" TO %I', service_role);
    EXECUTE format('GRANT USAGE ON SEQUENCE "audit_events_id_seq", "outbox_events_id_seq" TO %I', service_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO %I', service_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO %I', service_role);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apihub_mgmt') THEN
    -- Management API hanya menambah event outbox; Worker yang menandai terbit atau mati.
    GRANT SELECT, INSERT ON "outbox_events" TO apihub_mgmt;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'apihub_worker') THEN
    -- DELETE hanya untuk purge outbox terbit >30 hari (SDD §6.4).
    GRANT SELECT, INSERT, UPDATE, DELETE ON "outbox_events" TO apihub_worker;
  END IF;
END
$$;
