//! Suspender, acordar e desligar o Mac, pelo NSWorkspace (o Tauri não expõe isso).
use block2::RcBlock;
use objc2_app_kit::{
    NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceWillPowerOffNotification,
    NSWorkspaceWillSleepNotification,
};
use objc2_foundation::{NSNotification, NSNotificationName};
use std::ptr::NonNull;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PowerEvent {
    Suspend,
    Resume,
    Shutdown,
}

/// Registra para a vida toda do app. Chamar na thread principal.
pub fn observe(handler: impl Fn(PowerEvent) + Clone + 'static) {
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let names: [(&'static NSNotificationName, PowerEvent); 3] = unsafe {
        [
            (NSWorkspaceWillSleepNotification, PowerEvent::Suspend),
            (NSWorkspaceDidWakeNotification, PowerEvent::Resume),
            (NSWorkspaceWillPowerOffNotification, PowerEvent::Shutdown),
        ]
    };
    for (name, event) in names {
        let handler = handler.clone();
        let block = RcBlock::new(move |_: NonNull<NSNotification>| handler(event));
        let token = unsafe {
            center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block)
        };
        std::mem::forget(token);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn cada_aviso_do_sistema_vira_o_evento_certo() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        observe(move |e| sink.lock().unwrap().push(e));
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        unsafe {
            center.postNotificationName_object(NSWorkspaceWillSleepNotification, None);
            center.postNotificationName_object(NSWorkspaceDidWakeNotification, None);
            center.postNotificationName_object(NSWorkspaceWillPowerOffNotification, None);
        }
        assert_eq!(
            *seen.lock().unwrap(),
            [PowerEvent::Suspend, PowerEvent::Resume, PowerEvent::Shutdown]
        );
    }
}
