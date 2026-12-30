//! Como o app foi aberto.
use objc2_foundation::NSAppleEventManager;

const fn code(s: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*s)
}

/// O macOS marca o evento de abertura quando o app sobe como item de login. Só vale
/// durante a inicialização, na thread principal.
pub fn at_login() -> bool {
    let manager = NSAppleEventManager::sharedAppleEventManager();
    let Some(event) = manager.currentAppleEvent() else { return false };
    event.eventID() == code(b"oapp")
        && event.paramDescriptorForKeyword(code(b"prdt")).is_some_and(|d| d.enumCodeValue() == code(b"lgit"))
}
