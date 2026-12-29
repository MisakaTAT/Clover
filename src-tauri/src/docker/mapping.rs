use crate::features::containers::types::Container;
use crate::features::images::types::Image;
use crate::utils::formatting::{format_bytes_i64, format_time_ago_from_unix, format_unix_seconds};
use bollard::models::{ContainerSummary, ImageSummary, PortSummary};

pub(crate) const SAFE_PULL_SOURCE: &str = "com.clover.safe-pull.source";

/// Docker stores the pinned image ID in Config.Image. Keep the source tag for future updates
/// only while it is associated with the same pin.
pub(crate) fn source_image(image: String, labels: Option<&std::collections::HashMap<String, String>>) -> String {
    if let Some((pin, source)) = labels
        .and_then(|m| m.get(SAFE_PULL_SOURCE))
        .and_then(|s| s.split_once(' '))
        && pin.starts_with("sha256:")
        && pin == image
        && !source.is_empty()
    {
        return source.to_owned();
    }
    image
}

fn format_port_ip(ip: &str) -> String {
    if ip.contains(':') && !ip.starts_with('[') {
        format!("[{ip}]")
    } else {
        ip.to_string()
    }
}

fn format_ports(ports: &[PortSummary]) -> String {
    ports
        .iter()
        .filter_map(|port| match (port.public_port, port.typ) {
            (Some(public_port), Some(port_type)) => {
                let ip = format_port_ip(port.ip.as_deref().unwrap_or("0.0.0.0"));
                Some(format!("{}:{}->{}/{}", ip, public_port, port.private_port, port_type))
            }
            (None, Some(port_type)) => Some(format!("{}/{}", port.private_port, port_type)),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn short_container_id(id: &str) -> String {
    id.get(..12.min(id.len())).unwrap_or(id).to_string()
}

pub(crate) fn container_name(names: Option<&[String]>) -> String {
    names
        .and_then(|names| names.first())
        .map(|n| n.trim_start_matches('/').to_string())
        .unwrap_or_default()
}

pub(crate) fn stack_label(labels: &std::collections::HashMap<String, String>) -> Option<&String> {
    labels
        .get("com.docker.compose.project")
        .or_else(|| labels.get("com.docker.stack.namespace"))
}

pub fn api_container_to_dto(c: &ContainerSummary) -> Container {
    let name = container_name(c.names.as_deref());
    let ip = c
        .network_settings
        .as_ref()
        .and_then(|settings| settings.networks.as_ref())
        .into_iter()
        .flat_map(|networks| networks.values())
        .filter_map(|n| n.ip_address.as_deref())
        .find(|ip| !ip.is_empty())
        .map(str::to_owned);

    let mut volumes: Vec<String> = c
        .mounts
        .as_deref()
        .unwrap_or_default()
        .iter()
        .filter(|m| m.typ.as_deref() == Some("volume"))
        .filter_map(|m| m.name.as_ref())
        .filter(|s| !s.is_empty())
        .cloned()
        .collect();
    volumes.sort();
    volumes.dedup();

    let mut networks: Vec<String> = c
        .network_settings
        .as_ref()
        .and_then(|settings| settings.networks.as_ref())
        .map(|networks| networks.keys().filter(|name| !name.is_empty()).cloned().collect())
        .unwrap_or_default();
    networks.sort();
    networks.dedup();

    let stack = c.labels.as_ref().and_then(stack_label).cloned().unwrap_or_default();

    Container {
        id: short_container_id(c.id.as_deref().unwrap_or_default()),
        name,
        image_id: c.image_id.clone(),
        image: source_image(c.image.clone().unwrap_or_default(), c.labels.as_ref()),
        state: c.state.map(|v| v.to_string()).unwrap_or_default(),
        status: c.status.clone().unwrap_or_default(),
        stack,
        ip,
        ports: format_ports(c.ports.as_deref().unwrap_or(&[])),
        created_at: format_unix_seconds(c.created.unwrap_or_default()),
        created_ago: format_time_ago_from_unix(c.created.unwrap_or_default()),
        volumes,
        networks,
    }
}

pub fn api_image_to_dto(img: &ImageSummary, reference: &str, used_by_count: u32) -> Image {
    let (repository, tag) = reference
        .rsplit_once(':')
        .filter(|(_, tag)| !tag.contains('/'))
        .unwrap_or((reference, "latest"));
    Image {
        id: img.id.clone(),
        repository: repository.into(),
        tag: tag.into(),
        size: format_bytes_i64(img.size),
        created_at: format_unix_seconds(img.created),
        created_ago: format_time_ago_from_unix(img.created),
        used_by_count,
    }
}
