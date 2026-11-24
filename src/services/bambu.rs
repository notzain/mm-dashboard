use rumqttc::{AsyncClient, Event, MqttOptions, Packet, QoS, TlsConfiguration, Transport};
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};
use std::net::{Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoredBambuAuth {
    pub ip: String,
    pub serial: String,
    pub access_code: String,
}

fn auth_path() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let dir = PathBuf::from(home).join(".mm-dashboard");
        let _ = std::fs::create_dir_all(&dir);
        dir.join("bambu_auth.json")
    } else {
        PathBuf::from(".mm_bambu_auth.json")
    }
}

pub fn load_saved_auth() -> Option<StoredBambuAuth> {
    let raw = std::fs::read_to_string(auth_path()).ok()?;
    let auth: StoredBambuAuth = serde_json::from_str(&raw).ok()?;
    if auth.ip.trim().is_empty() || auth.serial.trim().is_empty() || auth.access_code.trim().is_empty() {
        return None;
    }
    Some(auth)
}

pub fn save_auth(auth: &StoredBambuAuth) {
    if let Ok(json) = serde_json::to_string_pretty(auth) {
        let path = auth_path();
        if std::fs::write(&path, json).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
    }
}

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
    pub chamber_light: Option<bool>,
    pub print_error: i64,
    pub trays: Vec<FilamentTray>,
    pub message: String,
}

#[derive(Clone)]
pub struct BambuMqttClient {
    pub client: AsyncClient,
    pub serial: String,
}

pub fn model_from_serial(serial: &str) -> Option<&'static str> {
    let s = serial.trim();
    if s.starts_with("030") {
        Some("Bambu Lab A1 mini")
    } else if s.starts_with("039") {
        Some("Bambu Lab A1")
    } else if s.starts_with("01P") {
        Some("Bambu Lab P1P")
    } else if s.starts_with("01S") {
        Some("Bambu Lab P1S")
    } else if s.starts_with("00M") {
        Some("Bambu Lab X1C")
    } else if s.starts_with("00W") {
        Some("Bambu Lab X1E")
    } else {
        None
    }
}

fn model_from_ssdp_code(code: &str) -> Option<&'static str> {
    match code.trim() {
        "N1" => Some("Bambu Lab A1 mini"),
        "N2S" => Some("Bambu Lab A1"),
        "C11" => Some("Bambu Lab P1P"),
        "C12" => Some("Bambu Lab P1S"),
        "BL-P001" => Some("Bambu Lab X1C"),
        _ => None,
    }
}

impl Default for BambuState {
    fn default() -> Self {
        let saved = load_saved_auth();
        let ip = std::env::var("MM_BAMBU_IP")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| saved.as_ref().map(|a| a.ip.clone()))
            .unwrap_or_default();
        let serial = std::env::var("MM_BAMBU_SERIAL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| saved.as_ref().map(|a| a.serial.clone()))
            .unwrap_or_default();
        let model = model_from_serial(&serial)
            .unwrap_or("Bambu Lab Printer")
            .to_string();
        Self {
            online: false,
            ip,
            serial,
            model,
            gcode_state: "OFFLINE".into(),
            progress_pct: 0,
            remaining_mins: 0,
            nozzle_temp: 0.0,
            bed_temp: 0.0,
            chamber_light: None,
            print_error: 0,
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
/// 1) Listens for SSDP multicast on ports `2021`, `1990`, and `1900` (with `SO_REUSEPORT` on Unix).
/// 2) Falls back to a fast parallel `/24` subnet probe on port `8883` (Bambu MQTT-TLS).
pub fn discover_printer(timeout_ms: u64) -> DiscoveredPrinter {
    let mcast_ip: Ipv4Addr = "239.255.255.250".parse().unwrap();
    let iface_ip = local_ipv4().unwrap_or(Ipv4Addr::UNSPECIFIED);
    let mut sockets: Vec<UdpSocket> = Vec::new();

    for port in [2021u16, 1990u16, 1900u16] {
        if let Ok(sock) = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP)) {
            let _ = sock.set_reuse_address(true);
            #[cfg(unix)]
            let _ = sock.set_reuse_port(true);
            let addr: SocketAddr = format!("0.0.0.0:{port}").parse().unwrap();
            if sock.bind(&addr.into()).is_ok() {
                let udp: UdpSocket = sock.into();
                let _ = udp.join_multicast_v4(&mcast_ip, &iface_ip);
                if iface_ip != Ipv4Addr::UNSPECIFIED {
                    let _ = udp.join_multicast_v4(&mcast_ip, &Ipv4Addr::UNSPECIFIED);
                }
                let _ = udp.set_nonblocking(true);
                sockets.push(udp);
            }
        }
    }

    if let Ok(tx) = UdpSocket::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0))) {
        let _ = tx.set_multicast_loop_v4(false);
        let _ = tx.set_multicast_ttl_v4(2);
        let _ = tx.set_nonblocking(true);
        let msearch_bambu = b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1990\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: urn:bambulab-com:device:3dprinter:1\r\n\r\n";
        let msearch_all = b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n";
        for port in [1990u16, 2021u16, 1900u16] {
            let target = SocketAddr::from((mcast_ip, port));
            let _ = tx.send_to(msearch_bambu, target);
            let _ = tx.send_to(msearch_all, target);
        }
        sockets.push(tx);
    }

    let deadline = Instant::now() + Duration::from_millis(timeout_ms.min(6000));
    let mut buf = [0u8; 2048];
    while Instant::now() < deadline {
        for sock in &sockets {
            if let Ok((len, src)) = sock.recv_from(&mut buf) {
                let pkt = String::from_utf8_lossy(&buf[..len]);
                let is_printer_announce =
                    pkt.starts_with("NOTIFY") || pkt.starts_with("HTTP/1.1 200");
                if is_printer_announce
                    && (pkt.contains("bambulab.com")
                        || pkt.contains("Bambu")
                        || pkt.contains("3dprinter"))
                {
                    let mut serial = String::new();
                    let mut ssdp_model: Option<String> = None;
                    for line in pkt.lines() {
                        let Some((key, val)) = line.split_once(':') else {
                            continue;
                        };
                        let key_lower = key.trim().to_ascii_lowercase();
                        let val_trimmed = val.trim();
                        if key_lower == "usn" {
                            let clean = val_trimmed
                                .strip_prefix("uuid:")
                                .unwrap_or(val_trimmed)
                                .split("::")
                                .next()
                                .unwrap_or("")
                                .trim();
                            if !clean.is_empty() {
                                serial = clean.to_string();
                            }
                        } else if key_lower == "devmodel.bambulab.com" && !val_trimmed.is_empty() {
                            ssdp_model = Some(
                                model_from_ssdp_code(val_trimmed)
                                    .map(str::to_string)
                                    .unwrap_or_else(|| format!("Bambu Lab {val_trimmed}")),
                            );
                        }
                    }
                    let model = model_from_serial(&serial)
                        .map(str::to_string)
                        .or(ssdp_model)
                        .unwrap_or_else(|| "Bambu Lab Printer".to_string());
                    return DiscoveredPrinter {
                        found: true,
                        ip: src.ip().to_string(),
                        serial,
                        model,
                    };
                }
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    // Fallback: fast parallel /24 subnet scan on port 8883 (Bambu MQTT-TLS) + 990 (FTPS) + TLS serial
    if let Some(local) = local_ipv4() {
        let octets = local.octets();
        let found_printer = std::sync::Mutex::new(None::<(String, String)>);
        let hosts: Vec<u8> = (1u8..=254u8).collect();
        std::thread::scope(|s| {
            for chunk in hosts.chunks(32) {
                let found_ref = &found_printer;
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
                                if let Some(serial) = probe_tls_serial(ip) {
                                    *found_ref.lock().unwrap() = Some((ip.to_string(), serial));
                                    return;
                                }
                            }
                        }
                    }
                });
            }
        });
        if let Some((ip, serial)) = found_printer.into_inner().unwrap_or(None) {
            let model = model_from_serial(&serial)
                .unwrap_or("Bambu Lab Printer")
                .to_string();
            return DiscoveredPrinter {
                found: true,
                ip,
                serial,
                model,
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
struct CertCaptureVerifier {
    captured: std::sync::Mutex<Option<Vec<u8>>>,
}

impl rustls::client::danger::ServerCertVerifier for CertCaptureVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        if let Ok(mut guard) = self.captured.lock() {
            *guard = Some(end_entity.as_ref().to_vec());
        }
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

/// Connects to `<ip>:8883` to read the printer's TLS certificate and extract the serial from Subject CN.
fn probe_tls_serial(ip: Ipv4Addr) -> Option<String> {
    let verifier = Arc::new(CertCaptureVerifier {
        captured: std::sync::Mutex::new(None),
    });
    let tls_config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .ok()?
    .dangerous()
    .with_custom_certificate_verifier(verifier.clone())
    .with_no_client_auth();

    let server_name = rustls::pki_types::ServerName::IpAddress(ip.into());
    let mut conn = rustls::ClientConnection::new(Arc::new(tls_config), server_name).ok()?;
    let mut stream =
        TcpStream::connect_timeout(&SocketAddr::from((ip, 8883)), Duration::from_millis(800)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    while conn.is_handshaking() {
        if conn.complete_io(&mut stream).is_err() {
            break;
        }
        if verifier.captured.lock().ok().and_then(|g| g.clone()).is_some() {
            break;
        }
    }

    let der = verifier.captured.lock().ok()?.clone()?;
    extract_subject_cn_serial(&der)
}

fn extract_subject_cn_serial(der: &[u8]) -> Option<String> {
    // OID 2.5.4.3 (commonName) in DER
    const CN_OID: [u8; 5] = [0x06, 0x03, 0x55, 0x04, 0x03];
    let mut candidates = Vec::new();
    let mut i = 0;
    while i + CN_OID.len() + 2 <= der.len() {
        if der[i..i + CN_OID.len()] == CN_OID {
            let tag = der[i + CN_OID.len()];
            let len = der[i + CN_OID.len() + 1] as usize;
            let start = i + CN_OID.len() + 2;
            if matches!(tag, 0x0C | 0x13 | 0x16) && len > 0 && len <= 64 && start + len <= der.len()
            {
                if let Ok(val) = std::str::from_utf8(&der[start..start + len]) {
                    candidates.push(val.trim().to_string());
                }
            }
        }
        i += 1;
    }
    // Prefer the last alphanumeric serial-like CN (Subject comes after Issuer in X.509)
    candidates
        .into_iter()
        .rev()
        .find(|s| s.len() >= 10 && s.chars().all(|c| c.is_ascii_alphanumeric()))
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
    mqtt_client: Arc<RwLock<Option<BambuMqttClient>>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        {
            let mut s = state.write().await;
            s.ip = ip.clone();
            s.serial = serial.clone();
            if let Some(m) = model_from_serial(&serial) {
                s.model = m.to_string();
            }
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
        {
            let mut guard = mqtt_client.write().await;
            *guard = Some(BambuMqttClient {
                client: client.clone(),
                serial: serial.clone(),
            });
        }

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
                Ok(Event::Incoming(Packet::ConnAck(_))) => {
                    let _ = client.subscribe(&report_topic, QoS::AtMostOnce).await;
                    let _ = client
                        .publish(
                            &request_topic,
                            QoS::AtMostOnce,
                            false,
                            r#"{"pushing":{"sequence_id":"0","command":"pushall"}}"#,
                        )
                        .await;
                }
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

/// Publishes a printer control command (`pause`, `resume`, `stop`, or `light`) over LAN MQTT.
pub async fn send_command(
    mqtt_client: &Arc<RwLock<Option<BambuMqttClient>>>,
    state: &Arc<RwLock<BambuState>>,
    action: &str,
    light_on: Option<bool>,
) -> Result<String, String> {
    let session = mqtt_client
        .read()
        .await
        .clone()
        .ok_or_else(|| "Printer is not connected via MQTT".to_string())?;

    if !state.read().await.online {
        return Err("Printer is offline".to_string());
    }

    let (payload, summary, updated_light) = match action {
        "pause" | "resume" | "stop" => (
            serde_json::json!({
                "print": {
                    "sequence_id": "0",
                    "command": action,
                }
            })
            .to_string(),
            format!("Sent MQTT {action}"),
            None,
        ),
        "light" => {
            let target_on = match light_on {
                Some(v) => v,
                None => !state.read().await.chamber_light.unwrap_or(false),
            };
            let mode = if target_on { "on" } else { "off" };
            (
                serde_json::json!({
                    "system": {
                        "sequence_id": "0",
                        "command": "ledctrl",
                        "led_node": "chamber_light",
                        "led_mode": mode,
                        "led_on_time": 500,
                        "led_off_time": 500,
                        "loop_times": 0,
                        "interval_time": 0,
                    }
                })
                .to_string(),
                format!("Chamber light {mode}"),
                Some(target_on),
            )
        }
        other => return Err(format!("Unsupported Bambu command: {other}")),
    };

    let topic = format!("device/{}/request", session.serial);
    session
        .client
        .publish(topic, QoS::AtMostOnce, false, payload)
        .await
        .map_err(|e| format!("MQTT publish failed: {e}"))?;

    if let Some(on) = updated_light {
        state.write().await.chamber_light = Some(on);
    }

    Ok(summary)
}

/// Uploads a `.gcode.3mf` file to the printer via FTPS (port 990) and starts the print via MQTT `project_file`.
pub async fn start_print_3mf(
    mqtt_client: &Arc<RwLock<Option<BambuMqttClient>>>,
    state: &Arc<RwLock<BambuState>>,
    local_path: &std::path::Path,
    remote_name: &str,
    title: &str,
    tray_id: u8,
) -> Result<String, String> {
    let session = mqtt_client
        .read()
        .await
        .clone()
        .ok_or_else(|| "Printer is not connected.".to_string())?;

    let (ip, online) = {
        let s = state.read().await;
        (s.ip.clone(), s.online)
    };
    if !online || ip.is_empty() {
        return Err("Printer is offline.".to_string());
    }

    let access_code = std::env::var("MM_BAMBU_ACCESS_CODE")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .or_else(|| load_saved_auth().map(|a| a.access_code))
        .ok_or_else(|| "Missing printer access code — reconnect printer first.".to_string())?;

    let local_owned = local_path.to_path_buf();
    let remote_owned = remote_name.to_string();
    let ip_owned = ip.clone();
    tokio::task::spawn_blocking(move || upload_ftps(&ip_owned, &access_code, &local_owned, &remote_owned))
        .await
        .map_err(|e| format!("Upload task error: {e}"))??;

    let use_ams = tray_id < 4;
    let payload = serde_json::json!({
        "print": {
            "sequence_id": "0",
            "command": "project_file",
            "param": "Metadata/plate_1.gcode",
            "subtask_name": title,
            "url": format!("ftp:///{remote_name}"),
            "timelapse": false,
            "bed_type": "auto",
            "bed_leveling": true,
            "flow_cali": true,
            "vibration_cali": true,
            "layer_inspect": false,
            "use_ams": use_ams,
            "ams_mapping": [tray_id]
        }
    })
    .to_string();

    let topic = format!("device/{}/request", session.serial);
    session
        .client
        .publish(topic, QoS::AtMostOnce, false, payload)
        .await
        .map_err(|e| format!("MQTT publish failed: {e}"))?;

    let msg = format!("Started {title} on Slot {}", tray_id + 1);
    state.write().await.message = msg.clone();
    Ok(msg)
}

fn upload_ftps(
    ip: &str,
    access_code: &str,
    local_path: &std::path::Path,
    remote_name: &str,
) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut child = Command::new("curl")
        .args([
            "--silent",
            "--show-error",
            "--fail",
            "--ftp-ssl",
            "--insecure",
            "--connect-timeout",
            "8",
            "--config",
            "-",
            "-T",
        ])
        .arg(local_path)
        .arg(format!("ftps://{ip}:990/{remote_name}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to invoke curl for FTPS upload: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let cfg = format!("user = \"bblp:{access_code}\"\n");
        let _ = stdin.write_all(cfg.as_bytes());
    }

    let out = child
        .wait_with_output()
        .map_err(|e| format!("FTPS upload failed: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("FTPS upload failed: {err}"));
    }
    Ok(())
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
    if let Some(err) = print.get("print_error").and_then(|v| v.as_i64()) {
        s.print_error = err;
    }
    if let Some(lights) = print.get("lights_report").and_then(|v| v.as_array()) {
        for light in lights {
            if light.get("node").and_then(|v| v.as_str()) == Some("chamber_light") {
                if let Some(mode) = light.get("mode").and_then(|v| v.as_str()) {
                    s.chamber_light = Some(mode == "on");
                }
            }
        }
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
