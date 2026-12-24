use std::collections::BTreeMap;
use std::net::IpAddr;

use super::dashboard_types::{HostNetworkInterface, NetworkSample};
use crate::utils::metrics::{NetworkCounters, trim_metric_window};

#[derive(Default)]
pub(super) struct Interfaces(BTreeMap<String, Interface>);

struct Interface {
    address: Option<IpAddr>,
    is_default: bool,
    counters: NetworkCounters,
}

fn candidate(name: &str) -> bool {
    !matches!(name, "lo" | "lo0" | "docker0" | "docker_gwbridge")
        && !name.starts_with("veth")
        && !name
            .strip_prefix("br-")
            .is_some_and(|id| id.len() == 12 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn address_rank(ip: &IpAddr) -> u8 {
    match ip {
        IpAddr::V4(v4) if !v4.is_link_local() => 0,
        IpAddr::V6(v6) if !v6.is_unicast_link_local() => 1,
        _ => 2,
    }
}

// The system default can differ from a destination-specific VPN route.
#[cfg(target_os = "macos")]
fn primary_interface(_: &sysinfo::Networks) -> Option<String> {
    use system_configuration::{
        core_foundation::{
            base::{CFType, TCFType},
            dictionary::CFDictionary,
            string::CFString,
        },
        dynamic_store::SCDynamicStoreBuilder,
    };

    let store = SCDynamicStoreBuilder::new("Clover").build()?;
    let key = CFString::new("PrimaryInterface");
    ["State:/Network/Global/IPv4", "State:/Network/Global/IPv6"]
        .into_iter()
        .find_map(|path| {
            let state = store.get(path)?.downcast_into::<CFDictionary>()?;
            let value = state.find(key.as_CFTypeRef())?;
            // SAFETY: the property list owns the CF value for the duration of this lookup.
            let interface = unsafe { CFType::wrap_under_get_rule(*value) };
            Some(interface.downcast_into::<CFString>()?.to_string())
        })
}

fn linux_default(line: &str) -> Option<(u32, &str)> {
    let fields: Vec<_> = line.split_whitespace().collect();
    let (name, flags, metric) = match fields.as_slice() {
        [name, "00000000", _, flags, _, _, metric, "00000000", ..] => (*name, *flags, metric.parse().ok()?),
        [
            "00000000000000000000000000000000",
            "00",
            _,
            _,
            _,
            metric,
            _,
            _,
            flags,
            name,
        ] => (*name, *flags, u32::from_str_radix(metric, 16).ok()?),
        _ => return None,
    };
    let flags = u32::from_str_radix(flags, 16).ok()?;
    // RTF_UP, excluding RTF_REJECT (including the IPv6 unreachable default).
    (flags & 0x201 == 1 && candidate(name)).then_some((metric, name))
}

#[cfg(target_os = "linux")]
fn primary_interface(_: &sysinfo::Networks) -> Option<String> {
    ["/proc/net/route", "/proc/net/ipv6_route"]
        .into_iter()
        .find_map(|path| {
            std::fs::read_to_string(path)
                .ok()?
                .lines()
                .filter_map(linux_default)
                .min_by_key(|(metric, _)| *metric)
                .map(|(_, name)| name.to_owned())
        })
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
// Ask the local routing table for a source address. No datagrams are sent.
fn primary_interface(networks: &sysinfo::Networks) -> Option<String> {
    use std::net::UdpSocket;
    [("0.0.0.0:0", "192.0.2.1:9"), ("[::]:0", "[2001:db8::1]:9")]
        .into_iter()
        .find_map(|(bind, target)| {
            let socket = UdpSocket::bind(bind).ok()?;
            socket.connect(target).ok()?;
            let ip = socket.local_addr().ok()?.ip();
            networks
                .iter()
                .find(|(_, net)| net.ip_networks().iter().any(|n| n.addr == ip))
                .and_then(|(name, _)| name.to_str().map(str::to_owned))
        })
}

impl Interfaces {
    pub(super) fn local() -> Self {
        let mut interfaces = Self::default();
        let Ok(networks) = sysinfo::Networks::new_with_refreshed_list() else {
            return interfaces;
        };
        let primary = primary_interface(&networks);
        let at_ms = chrono::Utc::now().timestamp_millis();
        for (name, data) in &networks {
            let Some(name) = name.to_str() else {
                continue;
            };
            if !candidate(name) {
                continue;
            }
            let addresses = data
                .ip_networks()
                .iter()
                .map(|net| net.addr)
                .filter(|ip| !ip.is_loopback() && !ip.is_unspecified());
            let is_default = primary.as_deref() == Some(name);
            let address = addresses.min_by_key(address_rank);
            // Ignore inactive adapters and macOS discovery-only links.
            if (!is_default && address.is_none()) || name.starts_with("awdl") || name.starts_with("llw") {
                continue;
            }
            interfaces.0.insert(
                name.to_owned(),
                Interface {
                    address,
                    is_default,
                    counters: NetworkCounters {
                        at_ms,
                        rx: data.total_received(),
                        tx: data.total_transmitted(),
                    },
                },
            );
        }
        interfaces
    }

    pub(super) fn parse(output: &str, at_ms: i64) -> Self {
        let mut interfaces = Self::default();
        let mut default = None;
        for line in output.lines() {
            let mut parts = line.split_whitespace();
            let (Some(kind), Some(name)) = (parts.next(), parts.next()) else {
                continue;
            };
            match kind {
                "net" if candidate(name) => {
                    let mut bytes = parts.map(str::parse::<u64>);
                    if let (Some(Ok(rx)), Some(Ok(tx))) = (bytes.next(), bytes.next()) {
                        interfaces.0.insert(
                            name.to_owned(),
                            Interface {
                                address: None,
                                is_default: false,
                                counters: NetworkCounters { at_ms, rx, tx },
                            },
                        );
                    }
                }
                "addr" => {
                    if let Some(net) = interfaces.0.get_mut(name)
                        && let Some(ip) = parts.next().and_then(|s| s.parse::<IpAddr>().ok())
                        && net.address.is_none_or(|old| address_rank(&ip) < address_rank(&old))
                    {
                        net.address = Some(ip);
                    }
                }
                "route4" | "route6" => {
                    if let Some((metric, device)) = linux_default(&line[kind.len()..]) {
                        let rank = (kind == "route6", metric);
                        if interfaces.0.contains_key(device) && default.is_none_or(|(old, _)| rank < old) {
                            default = Some((rank, device));
                        }
                    }
                }
                _ => {}
            }
        }
        if let Some((_, name)) = default
            && let Some(net) = interfaces.0.get_mut(name)
        {
            net.is_default = true;
        }
        interfaces
    }

    pub(super) fn record(self, now: i64, previous: Vec<HostNetworkInterface>) -> Vec<HostNetworkInterface> {
        let mut histories: BTreeMap<_, _> = previous
            .into_iter()
            .map(|net| (net.name, (net.history, net.counters)))
            .collect();
        self.0
            .into_iter()
            .map(|(name, net)| {
                let (mut history, previous) = histories.remove(&name).unwrap_or_default();
                let (rx_per_sec, tx_per_sec) = history
                    .back()
                    .filter(|prev| prev.sampled_at <= now)
                    .and_then(|_| net.counters.rates_since(previous))
                    .unzip();
                // Compute the delta before replacing a point in the same chart second.
                trim_metric_window(&mut history, now, |point| point.sampled_at);
                history.push_back(NetworkSample {
                    sampled_at: now,
                    rx_per_sec,
                    tx_per_sec,
                });
                HostNetworkInterface {
                    name,
                    address: net.address.map(|ip| ip.to_string()),
                    is_default: net.is_default,
                    counters: net.counters,
                    history,
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_generated_links_and_prefers_the_lowest_metric_ipv4_default() {
        let output = "net lo 1 2
net docker0 1 2
net docker_gwbridge 1 2
net vethabcd 1 2
net br-0123456789ab 1 2
net br-office 1 2
net bond0 1 2
net wg0 1 2
net eth0 bad 3
route4 docker0 00000000 0100000A 0003 0 0 0 00000000 0 0 0
route4 br-office 00000000 0100000A 0003 0 0 100 00000000 0 0 0
route4 bond0 00000000 0100000A 0003 0 0 10 00000000 0 0 0
route6 00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 00000001 00000000 00000000 00000003 wg0
addr bond0 fe80::1
addr bond0 192.0.2.3";
        let interfaces = Interfaces::parse(output, 1000).record(1, vec![]);
        assert_eq!(
            interfaces.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(),
            ["bond0", "br-office", "wg0"]
        );
        assert_eq!(interfaces[0].address.as_deref(), Some("192.0.2.3"));
        assert!(interfaces[0].is_default);
        assert!(!interfaces[1].is_default && !interfaces[2].is_default);
        let ipv6 = Interfaces::parse("net wg0 1 2\nroute6 00000000000000000000000000000000 00 00000000000000000000000000000000 00 00000000000000000000000000000000 000000ff 00000000 00000000 00000003 wg0", 2000).record(2, interfaces);
        assert!(ipv6[0].is_default);
    }

    #[test]
    fn rates_follow_each_interface_and_never_span_a_reset_or_missing_reading() {
        let first = Interfaces::parse("net lan 100 200\nnet vpn 900 0", 1200).record(1, vec![]);
        assert_eq!(first[0].history[0].rx_per_sec, None);
        let second = Interfaces::parse("net vpn 900 500\nnet lan 350 200", 3700).record(3, first);
        assert_eq!(second[0].history[1].rx_per_sec, Some(100.));
        assert_eq!(second[0].history[1].tx_per_sec, Some(0.));
        assert_eq!(second[1].history[1].tx_per_sec, Some(200.));
        let reset = Interfaces::parse("net lan 12 1500", 5700).record(5, second);
        assert_eq!(reset[0].history[2].rx_per_sec, None);
        let again = Interfaces::parse("net vpn 4200 800", 7700).record(7, reset);
        assert_eq!(again[0].history.len(), 1);
        assert_eq!(again[0].history[0].tx_per_sec, None);
        let resumed = Interfaces::parse("net vpn 4500 900", 20000).record(20, again);
        assert_eq!(resumed[0].history.len(), 1);
        assert_eq!(resumed[0].history[0].rx_per_sec, None);
    }
}
