# Image Keycloak teroptimasi (kc.sh build) agar start produksi tidak membangun ulang saat boot.
# Opsi build-time di sini; opsi runtime (hostname, kredensial DB) diberikan lewat environment Compose.
ARG KEYCLOAK_IMAGE=quay.io/keycloak/keycloak:26.8.2

FROM ${KEYCLOAK_IMAGE} AS builder
ENV KC_DB=postgres \
    KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

FROM ${KEYCLOAK_IMAGE}
COPY --from=builder /opt/keycloak/ /opt/keycloak/
USER 1000
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized", "--import-realm"]
