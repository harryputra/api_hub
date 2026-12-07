-- Membalik migrasi 20261208000000_init (SDD §13.1). Bagian DDL tabel dibangkitkan
-- `prisma migrate diff --from-schema prisma/schema.prisma --to-empty --script`, lalu ditambah
-- pembalikan SQL kustom. Jalankan sebagai role pemilik skema:
--   prisma db execute --file prisma/migrations/20261208000000_init/down.sql
-- Baris riwayat migrasi ikut dihapus di akhir skrip sehingga `prisma migrate deploy` dapat
-- menerapkannya ulang (`migrate resolve --rolled-back` hanya berlaku untuk migrasi yang gagal).
-- Role layanan (apihub_mgmt, apihub_worker) milik infrastruktur dan tidak dihapus.

DO $$
DECLARE
  service_role text;
BEGIN
  FOREACH service_role IN ARRAY ARRAY['apihub_mgmt', 'apihub_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = service_role) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM %I', service_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE ON SEQUENCES FROM %I', service_role);
    END IF;
  END LOOP;
END
$$;

DROP TRIGGER "audit_events_no_truncate" ON "public"."audit_events";
DROP TRIGGER "audit_events_no_change" ON "public"."audit_events";
DROP TRIGGER "audit_events_chain" ON "public"."audit_events";
DROP FUNCTION "public"."apihub_audit_immutable"();
DROP FUNCTION "public"."apihub_audit_chain"();
DROP FUNCTION "public"."apihub_audit_canonical"("public"."audit_events");

-- CHECK constraint ikut terhapus bersama tabelnya.
-- DropForeignKey
ALTER TABLE "public"."organizations" DROP CONSTRAINT "organizations_parent_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."users" DROP CONSTRAINT "users_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."user_roles" DROP CONSTRAINT "user_roles_user_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."applications" DROP CONSTRAINT "applications_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."applications" DROP CONSTRAINT "applications_owner_user_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."app_memberships" DROP CONSTRAINT "app_memberships_application_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."app_memberships" DROP CONSTRAINT "app_memberships_user_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."app_environments" DROP CONSTRAINT "app_environments_application_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."oauth_clients" DROP CONSTRAINT "oauth_clients_app_environment_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_products" DROP CONSTRAINT "api_products_domain_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_products" DROP CONSTRAINT "api_products_classification_code_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_versions" DROP CONSTRAINT "api_versions_product_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_resources" DROP CONSTRAINT "api_resources_product_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_resources" DROP CONSTRAINT "api_resources_contract_approved_by_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_fields" DROP CONSTRAINT "api_fields_resource_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_fields" DROP CONSTRAINT "api_fields_classification_code_fkey";

-- DropForeignKey
ALTER TABLE "public"."constraint_attributes" DROP CONSTRAINT "constraint_attributes_resource_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_endpoints" DROP CONSTRAINT "api_endpoints_version_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_endpoints" DROP CONSTRAINT "api_endpoints_resource_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."api_scopes" DROP CONSTRAINT "api_scopes_product_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."endpoint_scopes" DROP CONSTRAINT "endpoint_scopes_endpoint_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."endpoint_scopes" DROP CONSTRAINT "endpoint_scopes_scope_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_requests" DROP CONSTRAINT "access_requests_application_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_requests" DROP CONSTRAINT "access_requests_app_environment_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_requests" DROP CONSTRAINT "access_requests_previous_request_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_requests" DROP CONSTRAINT "access_requests_renews_grant_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_requests" DROP CONSTRAINT "access_requests_submitted_by_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_items" DROP CONSTRAINT "request_items_request_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_items" DROP CONSTRAINT "request_items_product_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_scopes" DROP CONSTRAINT "request_item_scopes_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_scopes" DROP CONSTRAINT "request_item_scopes_scope_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_fields" DROP CONSTRAINT "request_item_fields_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_fields" DROP CONSTRAINT "request_item_fields_field_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_constraints" DROP CONSTRAINT "request_item_constraints_item_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."request_item_constraints" DROP CONSTRAINT "request_item_constraints_attribute_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."approval_steps" DROP CONSTRAINT "approval_steps_request_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."approval_steps" DROP CONSTRAINT "approval_steps_domain_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."approval_steps" DROP CONSTRAINT "approval_steps_decided_by_fkey";

-- DropForeignKey
ALTER TABLE "public"."approval_steps" DROP CONSTRAINT "approval_steps_policy_version_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_access_request_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_application_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_app_environment_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_product_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_policy_version_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."access_grants" DROP CONSTRAINT "access_grants_status_changed_by_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_scopes" DROP CONSTRAINT "grant_scopes_grant_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_scopes" DROP CONSTRAINT "grant_scopes_scope_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_field_entitlements" DROP CONSTRAINT "grant_field_entitlements_grant_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_field_entitlements" DROP CONSTRAINT "grant_field_entitlements_field_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_data_constraints" DROP CONSTRAINT "grant_data_constraints_grant_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."grant_data_constraints" DROP CONSTRAINT "grant_data_constraints_attribute_id_fkey";

-- DropTable
DROP TABLE "public"."organizations";

-- DropTable
DROP TABLE "public"."users";

-- DropTable
DROP TABLE "public"."user_roles";

-- DropTable
DROP TABLE "public"."applications";

-- DropTable
DROP TABLE "public"."app_memberships";

-- DropTable
DROP TABLE "public"."app_environments";

-- DropTable
DROP TABLE "public"."oauth_clients";

-- DropTable
DROP TABLE "public"."data_classifications";

-- DropTable
DROP TABLE "public"."api_domains";

-- DropTable
DROP TABLE "public"."api_products";

-- DropTable
DROP TABLE "public"."api_versions";

-- DropTable
DROP TABLE "public"."api_resources";

-- DropTable
DROP TABLE "public"."api_fields";

-- DropTable
DROP TABLE "public"."constraint_attributes";

-- DropTable
DROP TABLE "public"."api_endpoints";

-- DropTable
DROP TABLE "public"."api_scopes";

-- DropTable
DROP TABLE "public"."endpoint_scopes";

-- DropTable
DROP TABLE "public"."policy_versions";

-- DropTable
DROP TABLE "public"."access_requests";

-- DropTable
DROP TABLE "public"."request_items";

-- DropTable
DROP TABLE "public"."request_item_scopes";

-- DropTable
DROP TABLE "public"."request_item_fields";

-- DropTable
DROP TABLE "public"."request_item_constraints";

-- DropTable
DROP TABLE "public"."approval_steps";

-- DropTable
DROP TABLE "public"."access_grants";

-- DropTable
DROP TABLE "public"."grant_scopes";

-- DropTable
DROP TABLE "public"."grant_field_entitlements";

-- DropTable
DROP TABLE "public"."grant_data_constraints";

-- DropTable
DROP TABLE "public"."outbox_events";

-- DropTable
DROP TABLE "public"."audit_events";

-- Riwayat migrasi Prisma.
DELETE FROM "public"."_prisma_migrations" WHERE "migration_name" = '20261208000000_init';
