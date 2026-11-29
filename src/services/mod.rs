pub mod bambu;
pub mod calendar;
pub mod commute;
pub mod flights;
#[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
pub mod kiosk_dimmer;
pub mod makerworld;
pub mod network;
pub mod pihole;
pub mod polestar;
pub mod printables;
#[cfg(all(target_os = "linux", feature = "linux-kiosk"))]
pub mod self_update;
pub mod spotify;
pub mod timer;
pub mod voice;
pub mod wakeword;
pub mod weather;
pub mod wifi_qr;
