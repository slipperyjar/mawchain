# A "fresh VPS" for the P04 rehearsal: Ubuntu 24.04 with systemd, sshd, python3 and sudo, like a
# cloud image right after purchase. Everything else is installed by the playbooks.
# Build context: .work/image (run.sh copies this file and the extra CA certificates there).
ARG UBUNTU_IMAGE=mirror.gcr.io/library/ubuntu:24.04
FROM ${UBUNTU_IMAGE}
ENV DEBIAN_FRONTEND=noninteractive
# Extra CA certificates (an egress proxy of the build machine, the rehearsal TLS CA); may be empty.
COPY ca/ /usr/local/share/ca-certificates/degen-e2e/
RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv openssh-server python3 sudo \
      ca-certificates iproute2 curl \
 && update-ca-certificates \
 && rm -f /lib/systemd/system/multi-user.target.wants/* /etc/systemd/system/*.wants/* \
      /lib/systemd/system/local-fs.target.wants/* /lib/systemd/system/sockets.target.wants/*udev* \
      /lib/systemd/system/sockets.target.wants/*initctl* \
      /lib/systemd/system/sysinit.target.wants/systemd-tmpfiles-setup* \
 && systemctl enable ssh \
 && mkdir -p /root/.ssh && chmod 700 /root/.ssh \
 && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
