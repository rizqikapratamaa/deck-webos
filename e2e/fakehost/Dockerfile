# Fake host for integration and E2E tests (ADR-0015): sshd + tmux + procps + a docker CLI stub, user `deck` (uid 1001).
# alpine:3.22, pinned by digest. Update: docker buildx imagetools inspect alpine:3.22
FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache openssh-server openssh-sftp-server tmux procps coreutils findutils bash \
 && addgroup -g 1001 deck && adduser -D -u 1001 -G deck -s /bin/bash deck \
 && sed -i 's/^deck:!/deck:*/' /etc/shadow \
 && mkdir -p /srv/shared && chown deck:deck /srv/shared \
 && rm -f /etc/ssh/ssh_host_*
COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /entrypoint.sh
# docker CLI stub for the Containers app tests (ADR-0100)
COPY docker /usr/local/bin/docker
RUN chmod 755 /entrypoint.sh /usr/local/bin/docker
EXPOSE 22
ENTRYPOINT ["/entrypoint.sh"]
