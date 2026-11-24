use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS, TlsConfiguration, Transport};
use serde::Serialize;
use socket2::{Domain, Protocol, Socket, Type};
use std::net::{Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

#[derive(Clone, Debug, Serialize)]
pub struct FilamentTray {
    pub id: u8,
    pub label: String,
    pub material: String,
    pub color_hex: String,
    pub remain_pct: i32,
}

#[derive(Clone, Debug, Serialize)]
pub struct BambuState {
    pub online: bool,
    pub ip: String,
    pub serial: String,
    pub model: String,
    pub gcode_state: String,
    pub progress_pct: u8,
    pub remaining_mins: u32,
    pub nozzle_temp: f32,
    pub bed_temp: f32,
    pub trays: Vec<FilamentTray>,
    pub message: String,
}

impl Default for BambuState {
    fn default() -> Self {
        Self {
            online: false,
            ip: std::env::var("MM_BAMBU_IP").unwrap_or_default(),
            serial: std::env::var("MM_BAMBU_SERIAL").unwrap_or_default(),
            model: "Bambu Lab A1".into(),
            gcode_state: "OFFLINE".into(),
            progress_pct: 0,
            remaining_mins: 0,
            nozzle_temp: 0.0,
            bed_temp: 0.0,
            trays: vec![
                FilamentTray {
                    id: 0,
                    label: "External Spool".into(),
                    material: "PLA".into(),
                    color_hex: "#94a3b8".into(),
                    remain_pct: -1,
                },
            ],
            message: "Not connected".into(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct DiscoveredPrinter {
    pub found: bool,
    pub ip: String,
    pub serial: String,
    pub model: String,
}

fn local_ipv4() -> Option<Ipv4Addr> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("8.8.8.8:80").ok()?;
    match sock.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(ip) => Some(ip),
        _ => None,
    }
}

/// Discovers a Bambu Lab printer on the LAN:
/// 1) Listens for SSDP multicast on the active local interface (`239.255.255.250:2021`).
/// 2) Falls back to a fast parallel `/24` subnet probe on port `8883` (Bambu MQTT-TLS).
pub fn discover_printer(timeout_ms: u64) -> DiscoveredPrinter {
    let mcast_ip: Ipv4Addr = "239.255.255.250".parse().unwrap();
    let iface_ip = local_ipv4().unwrap_or(Ipv4Addr::UNSPECIFIED);
    let mut sockets: Vec<UdpSocket> = Vec::new();

    for port in [2021u16, 1990u16] {
        if let Ok(sock) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) {
            let _ = sock.set_reuse_address(true);
            let addr: SocketAddr = format!("0.0.0.0:{port}").parse().unwrap();
            if sock.bind(&addr.into()).is_ok() {
                let udp: UdpSocket = sock.into();
                let _ = udp.join_multicast_v4(&mcast_ip, &iface_ip);
                let _ = udp.set_read_timeout(Some(Duration::from_millis(150)));
                sockets.push(udp);
            }
        }
    }

    if let Ok(tx) = UdpSocket::bind(SocketAddr::from((iface_ip, 0))) {
        let _ = tx.set_read_timeout(Some(Duration::from_millis(150)));
        let msearch = b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1990\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: urn:bambulab-com:device:3dprinter:1\r\n\r\n";
        let _ = tx.send_to(msearch, "239.255.255.250:1990");
        let _ = tx.send_to(msearch, "239.255.255.250:2021");
        sockets.push(tx);
    }

    let deadline = Instant::now() + Duration::from_millis(timeout_ms.min(2000));
    let mut buf = [0u8; 2048];
    while Instant::now() < deadline {
        for sock in &sockets {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                let pkt = String::from_utf8_lossy(&buf[..len]);
                if pkt.contains("bambulab.com") || pkt.contains("Bambu") || pkt.contains("USN:") {
                    let mut serial = String::new();
                    let mut model = String::from("Bambu Lab A1");
                    for line in pkt.lines() {
                        let lower = line.to_ascii_lowercase();
                        if lower.starts_with("usn:") {
                            serial = line.split(':').nth(1).unwrap_or("").trim().to_string();
                        } else if lower.starts_with("devmodel.bambulab.com:") {
                            let m = line.split(':').nth(1).unwrap_or("").trim();
                            if !m.is_empty() {
                                model = format!("Bambu Lab {m}");
                            }
                        }
                    }
                    return DiscoveredPrinter {
                        found: true,
                        ip: src.ip().to_string(),
                        serial,
                        model,
                    };
                }
            }
        }
    }

    // Fallback: fast parallel /24 subnet scan on port 8883 (Bambu MQTT-TLS)
    if let Some(local) = local_ipv4() {
        let octets = local.octets();
        let found_ip = std::sync::Mutex::new(None::<String>);
        let hosts: Vec<u8> = (1u8..=254u8).collect();
        std::thread::scope(|s| {
            for chunk in hosts.chunks(32) {
                let found_ref = &found_ip;
                s.spawn(move || {
                    for &last in chunk {
                        if found_ref.lock().unwrap().is_some() {
                            return;
                        }
                        let ip = Ipv4Addr::new(octets[0], octets[1], octets[2], last);
                        if ip == local {
                            continue;
                        }
                        let addr = SocketAddr::from((ip, 8883));
                        if TcpStream::connect_timeout(&addr, Duration::from_millis(350)).is_ok() {
                            // Confirm port 990 (FTPS) is also open so we don't match an unrelated MQTT broker
                            let ftps = SocketAddr::from((ip, 990));
                            if TcpStream::connect_timeout(&ftps, Duration::from_millis(350)).is_ok() {
                                *found_ref.lock().unwrap() = Some(ip.to_string());
                                return;
                            }
                        }
                    }
                });
            }
        });
        if let Some(ip) = found_ip.into_inner().unwrap_or(None) {
            return DiscoveredPrinter {
                found: true,
                ip,
                serial: String::new(),
                model: "Bambu Lab Printer (Port 8883/990)".into(),
            };
        }
    }

    DiscoveredPrinter {
        found: false,
        ip: String::new(),
        serial: String::new(),
        model: String::new(),
    }
}

#[derive(Debug)]
struct AcceptAnyCert;

impl rustls::client::danger::ServerCertVerifier for AcceptAnyCert {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Spawns a background MQTT-over-TLS listener to `<ip>:8883` for live Bambu A1 telemetry.
pub fn spawn_mqtt_listener(
    ip: String,
    serial: String,
    access_code: String,
    state: Arc<RwLock<BambuState>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        {
            let mut s = state.write().await;
            s.ip = ip.clone();
            s.serial = serial.clone();
            s.message = "Connecting to printer...".into();
        }

        let mut opts = MqttOptions::new("mm-dashboard", &ip, 8883);
        opts.set_credentials("bblp", &access_code);
        opts.set_keep_alive(Duration::from_secs(15));

        let tls_config = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .expect("TLS versions")
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptAnyCert))
        .with_no_client_auth();

        opts.set_transport(Transport::Tls(TlsConfiguration::Rustls(Arc::new(
            tls_config,
        ))));

        let (client, mut eventloop) = AsyncClient::new(opts, 16);
        let report_topic = format!("device/{serial}/report");
        let request_topic = format!("device/{serial}/request");

        let _ = client.subscribe(&report_topic, QoS::AtMostOnce).await;
        let _ = client
            .publish(
                &request_topic,
                QoS::AtMostOnce,
                false,
                r#"{"pushing":{"sequence_id":"0","command":"pushall"}}"#,
            )
            .await;

        loop {
            match eventloop.poll().await {
                Ok(Event::Incoming(Packet::Publish(pub_msg))) => {
                    if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&pub_msg.payload)
                    {
                        apply_report_json(&state, &json).await;
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    let mut s = state.write().await;
                    s.online = false;
                    s.gcode_state = "OFFLINE".into();
                    s.message = format!("Disconnected: {e}");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    })
}

async fn apply_report_json(state: &Arc<RwLock<BambuState>>, json: &serde_json::Value) {
    let Some(print) = json.get("print") else {
        return;
    };
    let mut s = state.write().await;
    s.online = true;
    s.message = "Connected (LAN MQTT)".into();

    if let Some(gs) = print.get("gcode_state").and_then(|v| v.as_str()) {
        s.gcode_state = gs.to_string();
    }
    if let Some(pct) = print.get("mc_percent").and_then(|v| v.as_u64()) {
        s.progress_pct = pct as u8;
    }
    if let Some(rem) = print.get("mc_remaining_time").and_then(|v| v.as_u64()) {
        s.remaining_mins = rem as u32;
    }
    if let Some(nt) = print.get("nozzle_temper").and_then(|v| v.as_f64()) {
        s.nozzle_temp = nt as f32;
    }
    if let Some(bt) = print.get("bed_temper").and_then(|v| v.as_f64()) {
        s.bed_temp = bt as f32;
    }

    if let Some(ams_arr) = print.pointer("/ams/ams").and_then(|v| v.as_array()) {
        let mut parsed_trays = Vec::new();
        if let Some(first_unit) = ams_arr.first() {
            if let Some(trays) = first_unit.get("tray").and_then(|v| v.as_array()) {
                for (idx, t) in trays.iter().enumerate() {
                    let mat = t
                        .get("tray_type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Empty");
                    let raw_hex = t
                        .get("tray_color")
                        .and_then(|v| v.as_str())
                        .unwrap_or("64748BFF");
                    let hex = format!("#{}", &raw_hex.chars().take(6).collect::<String>());
                    let remain = t.get("remain").and_then(|v| v.as_i64()).unwrap_or(-1) as i32;
                    parsed_trays.push(FilamentTray {
                        id: idx as u8,
                        label: format!("AMS Slot {}", idx + 1),
                        material: mat.to_string(),
                        color_hex: hex,
                        remain_pct: remain,
                    });
                }
            }
        }
        if !parsed_trays.is_empty() {
            s.trays = parsed_trays;
        }
    }
}
