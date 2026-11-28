#!/usr/bin/env bash
# Diagnose Docker bridge networking and load the veth kernel module when needed.
set -euo pipefail

echo '== Virtualization =='
systemd-detect-virt || true

echo
echo '== veth module =='
sudo modprobe veth
printf 'modprobe exit: %s\n' "$?"
lsmod | grep '^veth' || true
modinfo veth | sed -n '1,20p'

echo
echo '== Docker service permissions =='
systemctl show docker \
  -p CapabilityBoundingSet \
  -p AmbientCapabilities \
  -p PrivateNetwork \
  -p NoNewPrivileges

echo
echo '== Restart Docker =='
sudo systemctl restart docker
sudo systemctl --no-pager --full status docker
