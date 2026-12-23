ARG BASE_IMAGE=catthehacker/ubuntu:act-24.04
FROM ${BASE_IMAGE}

# GitHub-hosted Ubuntu jobs run as an unprivileged user with passwordless sudo.
# In particular, PostgreSQL's initdb refuses to run as root.
RUN useradd --create-home --shell /bin/bash runner \
    && printf '%s\n' 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/monoatlas-runner \
    && chmod 0440 /etc/sudoers.d/monoatlas-runner \
    && install -d -o runner -g runner /home/runner/toolcache
ENV HOME=/home/runner
USER runner
