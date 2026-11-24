use qrcode::render::svg;
use qrcode::QrCode;

/// Generates a crisp SVG Wi-Fi QR code (`WIFI:T:WPA;S:<ssid>;P:<pass>;;`).
pub fn generate_wifi_qr_svg(ssid: &str, password: &str) -> String {
    let payload = format!("WIFI:T:WPA;S:{ssid};P:{password};;");
    let Ok(code) = QrCode::new(payload.as_bytes()) else {
        return String::new();
    };
    code.render::<svg::Color>()
        .min_dimensions(200, 200)
        .dark_color(svg::Color("#0f172a"))
        .light_color(svg::Color("#ffffff"))
        .build()
}
