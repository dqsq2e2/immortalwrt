# SPDX-License-Identifier: GPL-2.0-only
include $(TOPDIR)/rules.mk

LUCI_TITLE:=ZTE ZX279133/ZX279132 NPU Hardware Telemetry for LuCI Overview & Vantage
LUCI_DESCRIPTION:=Real-time ZX279133/ZX279132 NPU hardware acceleration, Smart SQM v5 / PLCR-4K QoS, BTTL SEC crypto, and dual-slot status for LuCI Status Overview and Vantage Dashboard.
LUCI_DEPENDS:=@TARGET_zte_zx279133 +luci-base +rpcd-mod-ucode +ucode-mod-fs +ucode-mod-uci +zte-core
LUCI_PKGARCH:=all

PKG_NAME:=luci-app-zte-npu
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
