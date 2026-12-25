# The image every proof is checked in: Lean 4 and Mathlib, both pinned. Nothing else runs here.
# Mathlib comes as prebuilt files from Mathlib's own cache, so building this image takes minutes,
# not hours. The download is about 3 GB; unpacked it is 11 GB.
#
# Published as ghcr.io/logizel/libreresearcher-lean:<VERSION>. Change VERSION in this folder with
# every change to this file. When the app cannot pull the image, it builds this same file here.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0

ARG TARGETARCH

# git: Lake fetches Mathlib and its dependencies. curl: elan and the Mathlib cache.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

ENV ELAN_HOME=/opt/elan \
    PATH=/opt/elan/bin:$PATH

# elan, pinned by version and checksum, installs the one Lean version this image uses.
RUN set -eu; \
  case "${TARGETARCH:-amd64}" in \
    amd64) arch=x86_64; sum=797beeb1244d07a6887942f85b32b5c03339c5a69adbb24ffa6ca747eb6bd5e4 ;; \
    arm64) arch=aarch64; sum=bcbd317af7c5b6a14c55cbaa601045f4bd2513ec36ae38cc0764bd894e270695 ;; \
    *) echo "No Lean build for $TARGETARCH" >&2; exit 1 ;; \
  esac; \
  curl -fsSL -o /tmp/elan.tar.gz \
    "https://github.com/leanprover/elan/releases/download/v4.5.0/elan-$arch-unknown-linux-gnu.tar.gz"; \
  echo "$sum  /tmp/elan.tar.gz" | sha256sum -c -; \
  tar -xzf /tmp/elan.tar.gz -C /tmp; \
  /tmp/elan-init -y --no-modify-path --default-toolchain leanprover/lean4:v4.37.1; \
  rm -f /tmp/elan.tar.gz /tmp/elan-init

# A Lake project whose only dependency is Mathlib at the commit of its v4.37.1 tag. The checks
# read Mathlib's compiled files through the search path saved in /opt/lr/leanpath.
WORKDIR /opt/lr
RUN set -eu; \
  printf '%s\n' \
    'name = "lr"' \
    'defaultTargets = []' \
    '' \
    '[[require]]' \
    'name = "mathlib"' \
    'git = "https://github.com/leanprover-community/mathlib4"' \
    'rev = "58f6e1abecd1dd1ec62c854c5c1d0aa266502bcf"' > lakefile.toml; \
  echo 'leanprover/lean4:v4.37.1' > lean-toolchain; \
  lake update; \
  lake exe cache get; \
  lake env printenv LEAN_PATH > /opt/lr/leanpath; \
  rm -rf /root/.cache; \
  chmod -R a+rX /opt

ENV HOME=/tmp

LABEL org.opencontainers.image.source="https://github.com/logizel/LibreResearcher" \
      org.opencontainers.image.description="LibreResearcher proof checker: Lean 4 and Mathlib"

WORKDIR /tmp
