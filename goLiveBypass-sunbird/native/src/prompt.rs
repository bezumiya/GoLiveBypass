use std::process::{Command, Stdio};

use crate::types::json_escape;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BugPromptResult {
    pub cancelled: bool,
    pub title: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginPromptResult {
    pub cancelled: bool,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerPickerResult {
    pub cancelled: bool,
    pub server: String,
    pub country: String,
    pub ping_ms: Option<u32>,
    pub load: Option<u32>,
}

pub fn parse_delimited_pair(raw: &str, delim: char) -> (String, String) {
    let trimmed = raw.trim_end_matches(['\r', '\n']);
    match trimmed.split_once(delim) {
        Some((a, b)) => (a.trim().to_string(), b.trim().to_string()),
        None => (trimmed.trim().to_string(), String::new()),
    }
}

pub fn bug_prompt_to_json(res: &BugPromptResult) -> String {
    format!(
        "{{\"ok\":true,\"schema\":1,\"cancelled\":{},\"title\":{},\"description\":{}}}",
        if res.cancelled { "true" } else { "false" },
        json_escape(&res.title),
        json_escape(&res.description),
    )
}

pub fn login_prompt_to_json(res: &LoginPromptResult) -> String {
    format!(
        "{{\"ok\":true,\"schema\":1,\"cancelled\":{},\"username\":{},\"password\":{}}}",
        if res.cancelled { "true" } else { "false" },
        json_escape(&res.username),
        json_escape(&res.password),
    )
}

pub fn server_picker_to_json(res: &ServerPickerResult) -> String {
    let ping = match res.ping_ms {
        Some(v) => v.to_string(),
        None => "null".to_string(),
    };
    let load = match res.load {
        Some(v) => v.to_string(),
        None => "null".to_string(),
    };
    format!(
        "{{\"ok\":true,\"schema\":1,\"cancelled\":{},\"server\":{},\"country\":{},\"pingMs\":{},\"load\":{}}}",
        if res.cancelled { "true" } else { "false" },
        json_escape(&res.server),
        json_escape(&res.country),
        ping,
        load,
    )
}

#[cfg(not(target_os = "windows"))]
pub const GTK_DARK_CSS: &str = r#"
window.golive-win {
  background-color: #111214;
  color: #f2f3f5;
}
.golive-card {
  background-color: #1e1f22;
  border: 1px solid #2e3035;
  border-radius: 10px;
  padding: 20px;
}
.golive-title {
  color: #f2f3f5;
  font-size: 16px;
  font-weight: 700;
}
.golive-subtitle {
  color: #949ba4;
  font-size: 12px;
}
.golive-label {
  color: #b5bac1;
  font-size: 12px;
  font-weight: 600;
}
entry.golive-input {
  background-color: #111214;
  color: #f2f3f5;
  caret-color: #f2f3f5;
  border: 1px solid #3f4147;
  border-radius: 6px;
  padding: 8px 10px;
  min-height: 22px;
}
entry.golive-input:focus {
  border-color: #5865f2;
}
scrolledwindow.golive-scroll {
  border: 1px solid #3f4147;
  border-radius: 6px;
  background-color: #111214;
}
textview.golive-text, textview.golive-text text {
  background-color: #111214;
  color: #f2f3f5;
  caret-color: #f2f3f5;
  padding: 6px 8px;
}
button.golive-btn-secondary {
  background-image: none;
  background-color: #2b2d31;
  color: #dbdee1;
  border: 1px solid #3f4147;
  border-radius: 6px;
  padding: 7px 14px;
  font-weight: 600;
}
button.golive-btn-secondary:hover {
  background-color: #35373c;
}
button.golive-btn-primary {
  background-image: none;
  background-color: #5865f2;
  color: #ffffff;
  border: none;
  border-radius: 6px;
  padding: 7px 16px;
  font-weight: 600;
}
button.golive-btn-primary:hover {
  background-color: #4752c4;
}
"#;

#[cfg(not(target_os = "windows"))]
fn run_gtk_form(py_script: &str) -> Option<Result<(String, String), ()>> {
    let out = Command::new("python3")
        .args(["-I", "-c", py_script, GTK_DARK_CSS])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if out.status.code() == Some(2) {
        // Codigo 2 sinaliza indisponibilidade de GTK (cai para zenity).
        return None;
    }
    if !out.status.success() {
        return Some(Err(()));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    Some(Ok(parse_delimited_pair(&stdout, '\x1f')))
}

#[cfg(not(target_os = "windows"))]
const SHARED_FORM_SHELL_PY: &str = r####"
import cairo, math, sys
try:
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import Gtk, Gdk, GdkPixbuf
except Exception:
    sys.exit(2)

FORM_EXTRA_CSS = b"""
window.golive-form-win {
  background-color: #111214;
  color: #f2f3f5;
}
.golive-form-shell {
  background-color: #1e1f22;
  border: 1px solid #2e3035;
  border-radius: 14px;
}
.golive-form-panel {
  background-color: #18191c;
  border: 1px solid #282a30;
  border-radius: 10px;
  padding: 12px;
}
entry.golive-input {
  background-color: #111214;
  color: #f2f3f5;
  caret-color: #f2f3f5;
  border: 1px solid #2e3035;
  border-radius: 8px;
  padding: 8px 10px;
  min-height: 24px;
}
entry.golive-input:focus {
  border-color: #5865f2;
}
scrolledwindow.golive-scroll {
  border: 1px solid #2e3035;
  border-radius: 8px;
  background-color: #111214;
}
scrolledwindow.golive-scroll-focus {
  border: 1px solid #5865f2;
  border-radius: 8px;
  background-color: #111214;
}
button.golive-icon-close {
  background-image: none;
  background-color: #26282e;
  border: 1px solid #383b44;
  border-radius: 999px;
  min-width: 24px;
  min-height: 24px;
  padding: 2px;
}
button.golive-icon-close:hover {
  background-color: #f23f43;
  border-color: #f23f43;
}
.golive-safe-pill {
  background-color: rgba(35, 165, 90, 0.14);
  color: #23a55a;
  border: 1px solid rgba(35, 165, 90, 0.35);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
}
button.golive-btn-secondary {
  background-image: none;
  background-color: #26282e;
  color: #dbdee1;
  border: 1px solid #383b44;
  border-radius: 8px;
  padding: 7px 14px;
  font-weight: 600;
}
button.golive-btn-secondary:hover {
  background-color: #2b2d31;
}
button.golive-btn-primary {
  background-image: none;
  background-color: #5865f2;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  padding: 7px 16px;
  font-weight: 600;
}
button.golive-btn-primary:hover {
  background-color: #4752c4;
}
"""

def svg_pixbuf(svg, w, h):
    loader = GdkPixbuf.PixbufLoader.new_with_mime_type("image/svg+xml")
    loader.set_size(w, h)
    loader.write(svg.encode("utf-8"))
    loader.close()
    return loader.get_pixbuf()

def rrect(cr, x, y, w, h, r):
    r = max(0.0, min(r, w / 2.0, h / 2.0))
    cr.new_sub_path()
    cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cr.close_path()

def draw_form_header(cr, h, badge_text):
    cr.save()
    bx, by = 18.0, h / 2.0
    cr.move_to(bx, by - 11)
    cr.line_to(bx + 9, by - 7)
    cr.curve_to(bx + 9, by + 2, bx + 5, by + 8, bx, by + 11)
    cr.curve_to(bx - 5, by + 8, bx - 9, by + 2, bx - 9, by - 7)
    cr.close_path()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.22)
    cr.fill_preserve()
    cr.set_source_rgb(0.455, 0.506, 0.988)
    cr.set_line_width(1.8)
    cr.stroke()
    cr.move_to(bx + 1.5, by - 5.5); cr.line_to(bx - 2.5, by + 0.5); cr.line_to(bx + 0.5, by + 0.5)
    cr.line_to(bx - 1.5, by + 6.0); cr.line_to(bx + 3.0, by - 0.5); cr.line_to(bx, by - 0.5)
    cr.close_path()
    cr.set_source_rgb(1, 1, 1)
    cr.fill()

    cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(11.0)
    bext = cr.text_extents(badge_text)
    pw = bext.width + 18.0
    rrect(cr, 36.0, by - 11.0, pw, 22.0, 11.0)
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.16)
    cr.fill_preserve()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.45)
    cr.set_line_width(1.0)
    cr.stroke()
    cr.set_source_rgb(0.74, 0.78, 1.0)
    cr.move_to(45.0, by + 4.0)
    cr.show_text(badge_text)
    cr.restore()

def create_form_shell(title, w, h, badge_text):
    win = Gtk.Window(title=title)
    win.get_style_context().add_class("golive-form-win")
    win.set_default_size(w, h)
    win.set_resizable(False)
    win.set_position(Gtk.WindowPosition.CENTER)
    win.set_keep_above(True)
    win.set_decorated(False)
    win.set_border_width(12)

    shell = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
    shell.get_style_context().add_class("golive-form-shell")
    shell.set_border_width(14)
    win.add(shell)

    hdr_overlay = Gtk.Overlay()
    hdr_canvas = Gtk.DrawingArea()
    hdr_canvas.set_size_request(w - 52, 36)
    hdr_canvas.connect("draw", lambda _w, cr: (draw_form_header(cr, hdr_canvas.get_allocation().height, badge_text), True)[1])
    hdr_overlay.add(hdr_canvas)

    close_btn = Gtk.Button()
    close_btn.get_style_context().add_class("golive-icon-close")
    close_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e3e5e8" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
    close_btn.set_image(Gtk.Image.new_from_pixbuf(svg_pixbuf(close_svg, 14, 14)))
    close_btn.set_halign(Gtk.Align.END)
    close_btn.set_valign(Gtk.Align.CENTER)
    hdr_overlay.add_overlay(close_btn)

    hdr_ev = Gtk.EventBox()
    hdr_ev.add(hdr_overlay)
    hdr_ev.set_above_child(False)
    hdr_ev.connect("button-press-event", lambda _w, ev: win.begin_move_drag(ev.button, int(ev.x_root), int(ev.y_root), ev.time) if ev.button == 1 else None)
    shell.pack_start(hdr_ev, False, False, 0)
    return win, shell, close_btn

def make_badge_pill(svg, text):
    pill = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
    pill.get_style_context().add_class("golive-safe-pill")
    pill.pack_start(Gtk.Image.new_from_pixbuf(svg_pixbuf(svg, 14, 14)), False, False, 0)
    pill.pack_start(Gtk.Label(label=text), False, False, 0)
    return pill
"####;

#[cfg(not(target_os = "windows"))]
fn build_gtk_bug_report_python() -> String {
    let tmpl = r####"
__SHARED_FORM_SHELL__

css = Gtk.CssProvider()
css.load_from_data(sys.argv[1].encode("utf-8"))
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
css2 = Gtk.CssProvider()
css2.load_from_data(FORM_EXTRA_CSS)
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css2, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1)

if len(sys.argv) >= 2 and sys.argv[1] == "--check-svgs":
    sys.exit(0)

win, shell, close_btn = create_form_shell("Relatar Bug — GoLiveBypass by PDL", 470, 340, "REPORT")

panel = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
panel.get_style_context().add_class("golive-form-panel")
shell.pack_start(panel, True, True, 0)

title_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'
l1 = Gtk.Label(label="Título", xalign=0)
l1.get_style_context().add_class("golive-label")
entry = Gtk.Entry()
entry.set_placeholder_text("Resumo curto do problema")
entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.PRIMARY, svg_pixbuf(title_svg, 15, 15))
entry.get_style_context().add_class("golive-input")
panel.pack_start(l1, False, False, 0)
panel.pack_start(entry, False, False, 0)

l2 = Gtk.Label(label="Descrição", xalign=0)
l2.get_style_context().add_class("golive-label")
scroll = Gtk.ScrolledWindow()
scroll.set_min_content_height(118)
scroll.get_style_context().add_class("golive-scroll")
tv = Gtk.TextView()
tv.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
tv.get_style_context().add_class("golive-text")
tv.connect("focus-in-event", lambda *_: (scroll.get_style_context().add_class("golive-scroll-focus"), False)[1])
tv.connect("focus-out-event", lambda *_: (scroll.get_style_context().remove_class("golive-scroll-focus"), False)[1])
scroll.add(tv)
panel.pack_start(l2, False, False, 0)
panel.pack_start(scroll, True, True, 0)

footer = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
shield_ok_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#23a55a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>'
footer.pack_start(make_badge_pill(shield_ok_svg, "Logs sanitizados"), False, False, 0)
spacer = Gtk.Box()
footer.pack_start(spacer, True, True, 0)

btn_cancel = Gtk.Button(label="Cancelar")
btn_cancel.get_style_context().add_class("golive-btn-secondary")
send_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>'
btn_send = Gtk.Button()
btn_send_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
btn_send_box.pack_start(Gtk.Image.new_from_pixbuf(svg_pixbuf(send_svg, 14, 14)), False, False, 0)
btn_send_box.pack_start(Gtk.Label(label="Enviar"), False, False, 0)
btn_send.add(btn_send_box)
btn_send.get_style_context().add_class("golive-btn-primary")
footer.pack_start(btn_cancel, False, False, 0)
footer.pack_start(btn_send, False, False, 0)
shell.pack_start(footer, False, False, 0)

err_lbl = Gtk.Label(label="")
err_lbl.set_xalign(0)
err_lbl.get_style_context().add_class("golive-err")
panel.pack_start(err_lbl, False, False, 0)

result = {"ok": False}
def submit(*_):
    t = entry.get_text().strip()
    buf_now = tv.get_buffer()
    d = buf_now.get_text(buf_now.get_start_iter(), buf_now.get_end_iter(), True).strip()
    if not t:
        err_lbl.set_text("Informe um titulo antes de enviar.")
        entry.grab_focus()
        return
    if not d:
        err_lbl.set_text("Informe uma descricao do problema antes de enviar.")
        tv.grab_focus()
        return
    result["ok"] = True
    Gtk.main_quit()
def cancel(*_):
    Gtk.main_quit()
def on_key(_, ev):
    if ev.keyval == Gdk.KEY_Escape:
        cancel()
        return True
    if ev.keyval == Gdk.KEY_Return and (ev.state & Gdk.ModifierType.CONTROL_MASK):
        submit()
        return True
    return False

btn_send.connect("clicked", submit)
btn_cancel.connect("clicked", cancel)
close_btn.connect("clicked", cancel)
win.connect("delete-event", lambda *_: (cancel(), True)[1])
win.connect("key-press-event", on_key)
entry.connect("activate", lambda *_: tv.grab_focus())

if len(sys.argv) >= 3 and sys.argv[2] == "--check-only":
    sys.exit(0)
win.show_all()
entry.grab_focus()
Gtk.main()

if not result["ok"]:
    sys.exit(1)
buf = tv.get_buffer()
desc = buf.get_text(buf.get_start_iter(), buf.get_end_iter(), True)
sys.stdout.write(entry.get_text() + "\x1f" + desc)
"####;
    tmpl.replace("__SHARED_FORM_SHELL__", SHARED_FORM_SHELL_PY)
}

#[cfg(not(target_os = "windows"))]
fn build_gtk_login_python() -> String {
    let tmpl = r####"
__SHARED_FORM_SHELL__

css = Gtk.CssProvider()
css.load_from_data(sys.argv[1].encode("utf-8"))
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
css2 = Gtk.CssProvider()
css2.load_from_data(FORM_EXTRA_CSS)
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), css2, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1)

if len(sys.argv) >= 2 and sys.argv[1] == "--check-svgs":
    sys.exit(0)

win, shell, close_btn = create_form_shell("Login Proton — GoLiveBypass by PDL", 430, 268, "PROTON")

panel = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
panel.get_style_context().add_class("golive-form-panel")
shell.pack_start(panel, True, True, 0)

user_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 1 0-16 0"/></svg>'
l1 = Gtk.Label(label="Email ou usuário", xalign=0)
l1.get_style_context().add_class("golive-label")
user_entry = Gtk.Entry()
user_entry.set_placeholder_text("exemplo@proton.me")
user_entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.PRIMARY, svg_pixbuf(user_svg, 15, 15))
user_entry.get_style_context().add_class("golive-input")
panel.pack_start(l1, False, False, 0)
panel.pack_start(user_entry, False, False, 0)

lock_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
eye_show_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>'
eye_hide_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>'
pb_eye_show = svg_pixbuf(eye_show_svg, 15, 15)
pb_eye_hide = svg_pixbuf(eye_hide_svg, 15, 15)

l2 = Gtk.Label(label="Senha", xalign=0)
l2.get_style_context().add_class("golive-label")
pass_entry = Gtk.Entry()
pass_entry.set_visibility(False)
pass_entry.set_invisible_char("•")
pass_entry.set_placeholder_text("Senha Proton VPN")
pass_entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.PRIMARY, svg_pixbuf(lock_svg, 15, 15))
pass_entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.SECONDARY, pb_eye_show)
pass_entry.get_style_context().add_class("golive-input")
def toggle_pw(_e, pos, _ev):
    if pos == Gtk.EntryIconPosition.SECONDARY:
        vis = not pass_entry.get_visibility()
        pass_entry.set_visibility(vis)
        pass_entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.SECONDARY, pb_eye_hide if vis else pb_eye_show)
pass_entry.connect("icon-press", toggle_pw)
panel.pack_start(l2, False, False, 0)
panel.pack_start(pass_entry, False, False, 0)

footer = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
local_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#23a55a" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
footer.pack_start(make_badge_pill(local_svg, "Sessão local"), False, False, 0)
spacer = Gtk.Box()
footer.pack_start(spacer, True, True, 0)

btn_cancel = Gtk.Button(label="Cancelar")
btn_cancel.get_style_context().add_class("golive-btn-secondary")
login_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/></svg>'
btn_ok = Gtk.Button()
btn_ok_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
btn_ok_box.pack_start(Gtk.Image.new_from_pixbuf(svg_pixbuf(login_svg, 14, 14)), False, False, 0)
btn_ok_box.pack_start(Gtk.Label(label="Entrar"), False, False, 0)
btn_ok.add(btn_ok_box)
btn_ok.get_style_context().add_class("golive-btn-primary")
footer.pack_start(btn_cancel, False, False, 0)
footer.pack_start(btn_ok, False, False, 0)
shell.pack_start(footer, False, False, 0)

result = {"ok": False}
def submit(*_):
    result["ok"] = True
    Gtk.main_quit()
def cancel(*_):
    Gtk.main_quit()
def on_key(_, ev):
    if ev.keyval == Gdk.KEY_Escape:
        cancel()
        return True
    return False

btn_ok.connect("clicked", submit)
btn_cancel.connect("clicked", cancel)
close_btn.connect("clicked", cancel)
win.connect("delete-event", lambda *_: (cancel(), True)[1])
win.connect("key-press-event", on_key)
user_entry.connect("activate", lambda *_: pass_entry.grab_focus())
pass_entry.connect("activate", submit)

if len(sys.argv) >= 3 and sys.argv[2] == "--check-only":
    sys.exit(0)
win.show_all()
user_entry.grab_focus()
Gtk.main()

if not result["ok"]:
    sys.exit(1)
sys.stdout.write(user_entry.get_text() + "\x1f" + pass_entry.get_text())
"####;
    tmpl.replace("__SHARED_FORM_SHELL__", SHARED_FORM_SHELL_PY)
}

#[cfg(not(target_os = "windows"))]
pub fn prompt_bug_report() -> Result<String, String> {
    let gtk_script = build_gtk_bug_report_python();

    if let Some(res) = run_gtk_form(&gtk_script) {
        return match res {
            Ok((title, description)) => Ok(bug_prompt_to_json(&BugPromptResult {
                cancelled: false,
                title,
                description,
            })),
            Err(()) => Ok(bug_prompt_to_json(&BugPromptResult {
                cancelled: true,
                title: String::new(),
                description: String::new(),
            })),
        };
    }

    let sep = "\x1f";
    let base_args = [
        "--forms",
        "--title=Relatar Bug — GoLiveBypass by PDL",
        "--text=Preencha o título e a descrição (logs de rede e do plugin serão anexados):",
        "--separator",
        sep,
        "--add-entry=Título",
    ];
    let mut args_multi = base_args.to_vec();
    args_multi.push("--add-multiline-entry=Descrição");

    let out = match Command::new("zenity")
        .args(&args_multi)
        .stdin(Stdio::null())
        .output()
    {
        Ok(o) => {
            let err = String::from_utf8_lossy(&o.stderr);
            if !o.status.success() && err.contains("--add-multiline-entry") {
                let mut args_single = base_args.to_vec();
                args_single.push("--add-entry=Descrição");
                Command::new("zenity")
                    .args(&args_single)
                    .stdin(Stdio::null())
                    .output()
                    .map_err(|e| format!("Falha ao abrir zenity: {e}"))?
            } else {
                o
            }
        }
        Err(e) => return Err(format!("zenity indisponivel: {e}")),
    };

    if !out.status.success() {
        return Ok(bug_prompt_to_json(&BugPromptResult {
            cancelled: true,
            title: String::new(),
            description: String::new(),
        }));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let (title, description) = parse_delimited_pair(&stdout, '\x1f');
    Ok(bug_prompt_to_json(&BugPromptResult {
        cancelled: false,
        title,
        description,
    }))
}

#[cfg(not(target_os = "windows"))]
pub fn prompt_proton_login() -> Result<String, String> {
    let gtk_script = build_gtk_login_python();

    if let Some(res) = run_gtk_form(&gtk_script) {
        return match res {
            Ok((username, password)) => Ok(login_prompt_to_json(&LoginPromptResult {
                cancelled: false,
                username,
                password,
            })),
            Err(()) => Ok(login_prompt_to_json(&LoginPromptResult {
                cancelled: true,
                username: String::new(),
                password: String::new(),
            })),
        };
    }

    let sep = "\x1f";
    let args = [
        "--forms",
        "--title=Login Proton — GoLiveBypass by PDL",
        "--text=Entre com sua conta Proton VPN (Free ou paga):",
        "--separator",
        sep,
        "--add-entry=Email ou usuário",
        "--add-password=Senha",
    ];
    let out = Command::new("zenity")
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("zenity indisponivel: {e}"))?;

    if !out.status.success() {
        return Ok(login_prompt_to_json(&LoginPromptResult {
            cancelled: true,
            username: String::new(),
            password: String::new(),
        }));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let (username, password) = parse_delimited_pair(&stdout, '\x1f');
    Ok(login_prompt_to_json(&LoginPromptResult {
        cancelled: false,
        username,
        password,
    }))
}

#[cfg(target_os = "windows")]
fn run_windows_form(ps_script: &str) -> Result<String, String> {
    let out = Command::new("powershell")
        .args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps_script])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Falha ao abrir janela Windows: {e}"))?;
    if !out.status.success() {
        return Err("Janela de formulario fechada ou indisponivel.".into());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(target_os = "windows")]
pub fn prompt_bug_report() -> Result<String, String> {
    let ps = r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bg = [System.Drawing.Color]::FromArgb(30,31,34)
$inp = [System.Drawing.Color]::FromArgb(17,18,20)
$fg = [System.Drawing.Color]::FromArgb(242,243,245)
$muted = [System.Drawing.Color]::FromArgb(181,186,193)
$accent = [System.Drawing.Color]::FromArgb(88,101,242)
$sec = [System.Drawing.Color]::FromArgb(43,45,49)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Relatar Bug — GoLiveBypass by PDL'
$f.Size = New-Object System.Drawing.Size(470, 340)
$f.StartPosition = 'CenterScreen'; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false
$f.BackColor = $bg; $f.ForeColor = $fg; $f.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$h = New-Object System.Windows.Forms.Label; $h.Text = 'Relatar bug'; $h.Font = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold); $h.Location = '20,16'; $h.AutoSize = $true
$s = New-Object System.Windows.Forms.Label; $s.Text = 'Logs do plugin e diagnóstico de rede serão anexados.'; $s.ForeColor = $muted; $s.Location = '20,42'; $s.AutoSize = $true
$l1 = New-Object System.Windows.Forms.Label; $l1.Text = 'Título'; $l1.ForeColor = $muted; $l1.Location = '20,72'; $l1.AutoSize = $true
$t1 = New-Object System.Windows.Forms.TextBox; $t1.Location = '20,92'; $t1.Size = '414,26'; $t1.BackColor = $inp; $t1.ForeColor = $fg; $t1.BorderStyle = 'FixedSingle'
$l2 = New-Object System.Windows.Forms.Label; $l2.Text = 'Descrição'; $l2.ForeColor = $muted; $l2.Location = '20,128'; $l2.AutoSize = $true
$t2 = New-Object System.Windows.Forms.TextBox; $t2.Location = '20,148'; $t2.Size = '414,96'; $t2.Multiline = $true; $t2.BackColor = $inp; $t2.ForeColor = $fg; $t2.BorderStyle = 'FixedSingle'
$ca = New-Object System.Windows.Forms.Button; $ca.Text = 'Cancelar'; $ca.Location = '246,258'; $ca.Size = '88,32'; $ca.FlatStyle = 'Flat'; $ca.BackColor = $sec; $ca.ForeColor = $fg; $ca.FlatAppearance.BorderSize = 0; $ca.DialogResult = 'Cancel'
$err = New-Object System.Windows.Forms.Label; $err.Text = ''; $err.ForeColor = [System.Drawing.Color]::FromArgb(242,63,67); $err.Location = '20,248'; $err.Size = '414,18'
$ok = New-Object System.Windows.Forms.Button; $ok.Text = 'Enviar relato'; $ok.Location = '342,272'; $ok.Size = '92,32'; $ok.FlatStyle = 'Flat'; $ok.BackColor = $accent; $ok.ForeColor = [System.Drawing.Color]::White; $ok.FlatAppearance.BorderSize = 0
$ca.Location = '246,272'
$f.Size = New-Object System.Drawing.Size(470, 354)
$t1.Add_KeyDown({ if ($_.KeyCode -eq 'Enter') { $_.SuppressKeyPress = $true; $t2.Focus() | Out-Null } })
$ok.Add_Click({
  if ([string]::IsNullOrWhiteSpace($t1.Text)) { $err.Text = 'Informe um título antes de enviar.'; $t1.Focus() | Out-Null; return }
  if ([string]::IsNullOrWhiteSpace($t2.Text)) { $err.Text = 'Informe uma descrição do problema antes de enviar.'; $t2.Focus() | Out-Null; return }
  $f.DialogResult = 'OK'; $f.Close()
})
$f.CancelButton = $ca
$f.Controls.AddRange(@($h,$s,$l1,$t1,$l2,$t2,$err,$ca,$ok))
if ($f.ShowDialog() -eq 'OK') {
  [Console]::Out.Write(($t1.Text + [char]31 + $t2.Text))
} else { exit 1 }
"#;
    match run_windows_form(ps) {
        Ok(raw) => {
            let (title, description) = parse_delimited_pair(&raw, '\x1f');
            Ok(bug_prompt_to_json(&BugPromptResult {
                cancelled: false,
                title,
                description,
            }))
        }
        Err(_) => Ok(bug_prompt_to_json(&BugPromptResult {
            cancelled: true,
            title: String::new(),
            description: String::new(),
        })),
    }
}

#[cfg(target_os = "windows")]
pub fn prompt_proton_login() -> Result<String, String> {
    let ps = r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bg = [System.Drawing.Color]::FromArgb(30,31,34)
$inp = [System.Drawing.Color]::FromArgb(17,18,20)
$fg = [System.Drawing.Color]::FromArgb(242,243,245)
$muted = [System.Drawing.Color]::FromArgb(181,186,193)
$accent = [System.Drawing.Color]::FromArgb(88,101,242)
$sec = [System.Drawing.Color]::FromArgb(43,45,49)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Login Proton — GoLiveBypass by PDL'
$f.Size = New-Object System.Drawing.Size(410, 260)
$f.StartPosition = 'CenterScreen'; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false
$f.BackColor = $bg; $f.ForeColor = $fg; $f.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$h = New-Object System.Windows.Forms.Label; $h.Text = 'Conectar conta Proton VPN'; $h.Font = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold); $h.Location = '20,16'; $h.AutoSize = $true
$s = New-Object System.Windows.Forms.Label; $s.Text = 'Suas credenciais ficam salvas apenas localmente.'; $s.ForeColor = $muted; $s.Location = '20,42'; $s.AutoSize = $true
$l1 = New-Object System.Windows.Forms.Label; $l1.Text = 'Email ou usuário'; $l1.ForeColor = $muted; $l1.Location = '20,72'; $l1.AutoSize = $true
$t1 = New-Object System.Windows.Forms.TextBox; $t1.Location = '20,92'; $t1.Size = '354,26'; $t1.BackColor = $inp; $t1.ForeColor = $fg; $t1.BorderStyle = 'FixedSingle'
$l2 = New-Object System.Windows.Forms.Label; $l2.Text = 'Senha'; $l2.ForeColor = $muted; $l2.Location = '20,126'; $l2.AutoSize = $true
$t2 = New-Object System.Windows.Forms.TextBox; $t2.Location = '20,146'; $t2.Size = '354,26'; $t2.UseSystemPasswordChar = $true; $t2.BackColor = $inp; $t2.ForeColor = $fg; $t2.BorderStyle = 'FixedSingle'
$ca = New-Object System.Windows.Forms.Button; $ca.Text = 'Cancelar'; $ca.Location = '196,184'; $ca.Size = '84,32'; $ca.FlatStyle = 'Flat'; $ca.BackColor = $sec; $ca.ForeColor = $fg; $ca.FlatAppearance.BorderSize = 0; $ca.DialogResult = 'Cancel'
$ok = New-Object System.Windows.Forms.Button; $ok.Text = 'Entrar'; $ok.Location = '288,184'; $ok.Size = '86,32'; $ok.FlatStyle = 'Flat'; $ok.BackColor = $accent; $ok.ForeColor = [System.Drawing.Color]::White; $ok.FlatAppearance.BorderSize = 0; $ok.DialogResult = 'OK'
$f.AcceptButton = $ok; $f.CancelButton = $ca
$f.Controls.AddRange(@($h,$s,$l1,$t1,$l2,$t2,$ca,$ok))
if ($f.ShowDialog() -eq 'OK') {
  [Console]::Out.Write(($t1.Text + [char]31 + $t2.Text))
} else { exit 1 }
"#;
    match run_windows_form(ps) {
        Ok(raw) => {
            let (username, password) = parse_delimited_pair(&raw, '\x1f');
            Ok(login_prompt_to_json(&LoginPromptResult {
                cancelled: false,
                username,
                password,
            }))
        }
        Err(_) => Ok(login_prompt_to_json(&LoginPromptResult {
            cancelled: true,
            username: String::new(),
            password: String::new(),
        })),
    }
}

#[cfg(not(target_os = "windows"))]
const GTK_SERVER_PICKER_CSS: &str = r#"
.golive-chip {
  background-image: none;
  background-color: #2b2d31;
  color: #b5bac1;
  border: 1px solid #3f4147;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 600;
}
.golive-chip:hover {
  background-color: #35373c;
  color: #f2f3f5;
}
.golive-chip-active {
  background-image: none;
  background-color: #5865f2;
  color: #ffffff;
  border: 1px solid #5865f2;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 600;
}
button.golive-server-card {
  background-image: none;
  background-color: #1e1f22;
  color: #f2f3f5;
  border: 1px solid #2e3035;
  border-radius: 12px;
  padding: 12px 14px;
}
button.golive-server-card:hover {
  background-color: #26282d;
  border-color: #5865f2;
}
.golive-server-name {
  color: #f2f3f5;
  font-size: 14px;
  font-weight: 700;
}
.golive-server-meta {
  color: #949ba4;
  font-size: 12px;
}
.golive-pill-good {
  background-color: rgba(35, 165, 90, 0.16);
  color: #23a55a;
  border: 1px solid rgba(35, 165, 90, 0.35);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 700;
}
.golive-pill-warn {
  background-color: rgba(240, 178, 50, 0.16);
  color: #f0b232;
  border: 1px solid rgba(240, 178, 50, 0.35);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 700;
}
.golive-pill-bad {
  background-color: rgba(242, 63, 67, 0.16);
  color: #f23f43;
  border: 1px solid rgba(242, 63, 67, 0.35);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 700;
}
.golive-pill-neutral {
  background-color: #2b2d31;
  color: #b5bac1;
  border: 1px solid #3f4147;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 600;
}
.golive-skel-card {
  background-color: #1e1f22;
  border: 1px solid #282a2f;
  border-radius: 12px;
  padding: 12px 14px;
}
.golive-skel-block {
  background-color: #25272c;
  border-radius: 6px;
}
scrolledwindow.golive-list-scroll {
  border: none;
  background-color: transparent;
}
"#;

#[cfg(not(target_os = "windows"))]
const SHARED_FLAGS_PY: &str = r####"
COUNTRY_NAMES = {
    "US": "Estados Unidos", "NL": "Holanda", "JP": "Japão", "BR": "Brasil",
    "DE": "Alemanha", "FR": "França", "GB": "Reino Unido", "UK": "Reino Unido",
    "CA": "Canadá", "RO": "Romênia", "PL": "Polônia", "CH": "Suíça",
    "SE": "Suécia", "NO": "Noruega", "FI": "Finlândia", "ES": "Espanha",
    "IT": "Itália", "AU": "Austrália", "SG": "Singapura", "HK": "Hong Kong",
    "KR": "Coreia do Sul", "MX": "México", "AR": "Argentina", "CL": "Chile",
}

FLAG_SVGS = {
    "US": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" rx="3" fill="#b22234"/><path d="M0 3h28M0 7h28M0 11h28M0 15h28M0 19h28" stroke="#fff" stroke-width="1.5"/><rect width="12" height="10" rx="2" fill="#3c3b6e"/><circle cx="3" cy="3" r=".7" fill="#fff"/><circle cx="6" cy="3" r=".7" fill="#fff"/><circle cx="9" cy="3" r=".7" fill="#fff"/><circle cx="4.5" cy="5.5" r=".7" fill="#fff"/><circle cx="7.5" cy="5.5" r=".7" fill="#fff"/><circle cx="3" cy="8" r=".7" fill="#fff"/><circle cx="6" cy="8" r=".7" fill="#fff"/><circle cx="9" cy="8" r=".7" fill="#fff"/></svg>',
    "NL": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="7" fill="#ae1c28"/><rect y="7" width="28" height="6" fill="#fff"/><rect y="13" width="28" height="7" fill="#21468b"/></svg>',
    "JP": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" rx="3" fill="#fff"/><circle cx="14" cy="10" r="5" fill="#bc002d"/></svg>',
    "BR": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" rx="3" fill="#009c3b"/><polygon points="14,2 25,10 14,18 3,10" fill="#ffdf00"/><circle cx="14" cy="10" r="4" fill="#002776"/></svg>',
    "DE": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="7" fill="#111"/><rect y="7" width="28" height="6" fill="#dd0000"/><rect y="13" width="28" height="7" fill="#ffce00"/></svg>',
    "FR": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="9.3" height="20" fill="#0055a4"/><rect x="9.3" width="9.4" height="20" fill="#fff"/><rect x="18.7" width="9.3" height="20" fill="#ef4135"/></svg>',
    "GB": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" fill="#012169"/><path d="M0 0l28 20M28 0L0 20" stroke="#fff" stroke-width="3.5"/><path d="M0 0l28 20M28 0L0 20" stroke="#c8102e" stroke-width="1.8"/><path d="M14 0v20M0 10h28" stroke="#fff" stroke-width="5"/><path d="M14 0v20M0 10h28" stroke="#c8102e" stroke-width="3"/></svg>',
    "CA": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="7" height="20" fill="#ff0000"/><rect x="7" width="14" height="20" fill="#fff"/><rect x="21" width="7" height="20" fill="#ff0000"/><polygon points="14,4 16,9 19,8 17,12 19,14 14,13 14,16 14,13 9,14 11,12 9,8 12,9" fill="#ff0000"/></svg>',
    "RO": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="9.3" height="20" fill="#002b7f"/><rect x="9.3" width="9.4" height="20" fill="#fcd116"/><rect x="18.7" width="9.3" height="20" fill="#ce1126"/></svg>',
    "PL": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="10" fill="#fff"/><rect y="10" width="28" height="10" fill="#dc143c"/></svg>',
    "CH": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" fill="#d52b1e"/><rect x="11.5" y="4" width="5" height="12" fill="#fff"/><rect x="8" y="7.5" width="12" height="5" fill="#fff"/></svg>',
    "SE": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" fill="#006aa7"/><rect x="8" width="4" height="20" fill="#fecc00"/><rect y="8" width="28" height="4" fill="#fecc00"/></svg>',
    "NO": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" fill="#ba0c2f"/><rect x="7" width="5" height="20" fill="#fff"/><rect y="7.5" width="28" height="5" fill="#fff"/><rect x="8.2" width="2.6" height="20" fill="#00205b"/><rect y="8.7" width="28" height="2.6" fill="#00205b"/></svg>',
    "FI": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" fill="#fff"/><rect x="8" width="4.5" height="20" fill="#003580"/><rect y="7.5" width="28" height="4.5" fill="#003580"/></svg>',
    "ES": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="5" fill="#aa151b"/><rect y="5" width="28" height="10" fill="#f1bf00"/><rect y="15" width="28" height="5" fill="#aa151b"/></svg>',
    "IT": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="9.3" height="20" fill="#009246"/><rect x="9.3" width="9.4" height="20" fill="#fff"/><rect x="18.7" width="9.3" height="20" fill="#ce2b37"/></svg>',
    "SG": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="10" fill="#ef3340"/><rect y="10" width="28" height="10" fill="#fff"/><circle cx="7" cy="5" r="3" fill="#fff"/><circle cx="8.2" cy="5" r="2.5" fill="#ef3340"/></svg>',
    "MX": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="9.3" height="20" fill="#006847"/><rect x="9.3" width="9.4" height="20" fill="#fff"/><rect x="18.7" width="9.3" height="20" fill="#ce1126"/><circle cx="14" cy="10" r="2.3" fill="#8b5a2b"/></svg>',
    "AR": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="6.6" fill="#74acdf"/><rect y="6.6" width="28" height="6.8" fill="#fff"/><rect y="13.4" width="28" height="6.6" fill="#74acdf"/><circle cx="14" cy="10" r="2.2" fill="#f6b40e"/></svg>',
    "CL": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="10" fill="#fff"/><rect y="10" width="28" height="10" fill="#d52b1e"/><rect width="10" height="10" fill="#0039a6"/><circle cx="5" cy="5" r="2" fill="#fff"/></svg>',
}

_FLAG_CACHE = {}

def make_flag_pixbuf(code, w=28, h=20):
    c = (code or "").upper()
    key = (c, w, h)
    if key in _FLAG_CACHE:
        return _FLAG_CACHE[key]
    svg = FLAG_SVGS.get(c)
    if not svg:
        svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 20"><rect width="28" height="20" rx="3" fill="#2b2d31" stroke="#4e5058" stroke-width="1"/><circle cx="14" cy="10" r="5" fill="none" stroke="#949ba4" stroke-width="1.3"/><path d="M9 10h10M14 5v10" stroke="#949ba4" stroke-width="1.1"/></svg>'
    loader = GdkPixbuf.PixbufLoader.new_with_mime_type("image/svg+xml")
    loader.set_size(w, h)
    loader.write(svg.encode("utf-8"))
    loader.close()
    pb = loader.get_pixbuf()
    _FLAG_CACHE[key] = pb
    return pb

def extract_country(name, raw_country):
    rc = (raw_country or "").strip().upper()
    if len(rc) == 2 and rc.isalpha():
        return rc
    m = re.match(r"^([A-Z]{2})(?:[-#]|$)", (name or "").strip().upper())
    return m.group(1) if m else ""
"####;

#[cfg(not(target_os = "windows"))]
fn build_gtk_server_picker_python() -> String {
    let tmpl = r####"
import cairo, json, math, os, re, sys, time
try:
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import Gtk, Gdk, GLib, GdkPixbuf
except Exception:
    if len(sys.argv) > 1 and sys.argv[1] == "--render-sample":
        pass
    else:
        sys.exit(2)

__SHARED_FLAGS__

CSS = '''__CSS_BASE____CSS_PICKER__
window.golive-manual-win {
  background-color: #111214;
  color: #f2f3f5;
}
.golive-manual-shell {
  background-color: #1e1f22;
  border: 1px solid #2e3035;
  border-radius: 14px;
}
button.golive-icon-close {
  background-image: none;
  background-color: #26282e;
  border: 1px solid #383b44;
  border-radius: 999px;
  min-width: 24px;
  min-height: 24px;
  padding: 2px;
}
button.golive-icon-close:hover {
  background-color: #f23f43;
  border-color: #f23f43;
}
button.golive-server-card {
  background-image: none;
  background-color: #18191c;
  color: #f2f3f5;
  border: 1px solid #282a30;
  border-radius: 10px;
  padding: 10px 12px;
}
button.golive-server-card:hover {
  background-color: #22242a;
  border-color: #5865f2;
}
'''

def rrect(cr, x, y, w, h, r):
    r = max(0.0, min(r, w / 2.0, h / 2.0))
    cr.new_sub_path()
    cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cr.close_path()

def paint_shimmer_box(cr, x, y, w, h, r, t):
    cr.save()
    rrect(cr, x, y, w, h, r)
    cr.clip()
    phase = ((t * 0.75) % 1.8) - 0.4
    g = cairo.LinearGradient(x - w * 0.25, y, x + w * 1.25, y + h * 0.3)
    p0 = max(0.0, min(1.0, phase - 0.25))
    p1 = max(p0, min(1.0, phase))
    p2 = max(p1, min(1.0, phase + 0.25))
    g.add_color_stop_rgb(0.0, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(p0, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(p1, 0.235, 0.255, 0.329)
    g.add_color_stop_rgb(p2, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(1.0, 0.145, 0.153, 0.173)
    cr.set_source(g)
    cr.rectangle(x, y, w, h)
    cr.fill()
    cr.restore()

def draw_manual_header(cr, w, h, badge_text, count_text):
    cr.save()
    bx, by = 22.0, h / 2.0
    cr.move_to(bx, by - 11)
    cr.line_to(bx + 9, by - 7)
    cr.curve_to(bx + 9, by + 2, bx + 5, by + 8, bx, by + 11)
    cr.curve_to(bx - 5, by + 8, bx - 9, by + 2, bx - 9, by - 7)
    cr.close_path()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.22)
    cr.fill_preserve()
    cr.set_source_rgb(0.455, 0.506, 0.988)
    cr.set_line_width(1.8)
    cr.stroke()
    cr.move_to(bx + 1.5, by - 5.5); cr.line_to(bx - 2.5, by + 0.5); cr.line_to(bx + 0.5, by + 0.5)
    cr.line_to(bx - 1.5, by + 6.0); cr.line_to(bx + 3.0, by - 0.5); cr.line_to(bx, by - 0.5)
    cr.close_path()
    cr.set_source_rgb(1, 1, 1)
    cr.fill()

    cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(11.0)
    bext = cr.text_extents(badge_text)
    pw = bext.width + 18.0
    rrect(cr, 40.0, by - 11.0, pw, 22.0, 11.0)
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.16)
    cr.fill_preserve()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.45)
    cr.set_line_width(1.0)
    cr.stroke()
    cr.set_source_rgb(0.74, 0.78, 1.0)
    cr.move_to(49.0, by + 4.0)
    cr.show_text(badge_text)

    if count_text:
        cr.set_font_size(11.5)
        cext = cr.text_extents(count_text)
        cw = max(46.0, cext.width + 20.0)
        cx = w - 46.0 - cw
        rrect(cr, cx, by - 11.0, cw, 22.0, 11.0)
        cr.set_source_rgb(0.169, 0.176, 0.192)
        cr.fill()
        cr.set_source_rgb(0.86, 0.87, 0.89)
        cr.move_to(cx + (cw - cext.width) / 2.0, by + 4.0)
        cr.show_text(count_text)
    cr.restore()

def draw_skeleton_cards(cr, w, h, t):
    card_w = w
    card_h = 60.0
    gap = 10.0
    for idx in range(6):
        cy = idx * (card_h + gap)
        if cy + card_h > h:
            break
        rrect(cr, 0, cy, card_w, card_h, 10)
        cr.set_source_rgb(0.094, 0.098, 0.110)
        cr.fill_preserve()
        cr.set_source_rgb(0.155, 0.162, 0.180)
        cr.set_line_width(1.0)
        cr.stroke()
        paint_shimmer_box(cr, 14, cy + 18, 32, 23, 5, t + idx * 0.10)
        paint_shimmer_box(cr, 58, cy + 14, 132, 13, 5, t + idx * 0.10 + 0.12)
        paint_shimmer_box(cr, 58, cy + 33, 215, 10, 4, t + idx * 0.10 + 0.24)
        paint_shimmer_box(cr, card_w - 94, cy + 18, 76, 24, 12, t + idx * 0.10 + 0.32)

def svg_pixbuf(svg, w, h):
    loader = GdkPixbuf.PixbufLoader.new_with_mime_type("image/svg+xml")
    loader.set_size(w, h)
    loader.write(svg.encode("utf-8"))
    loader.close()
    return loader.get_pixbuf()

def signal_svg_pixbuf(ping_ms):
    if ping_ms is not None and ping_ms > 0:
        if ping_ms < 100:
            col = "#23a55a"; active_n = 4
        elif ping_ms <= 180:
            col = "#f0b232"; active_n = 3
        else:
            col = "#f23f43"; active_n = 2
    else:
        col = "#949ba4"; active_n = 0
    bars = []
    for i in range(4):
        bh = 4 + i * 3
        y = 14 - bh
        op = "1" if i < active_n else "0.24"
        bars.append(f'<rect x="{1 + i * 4}" y="{y}" width="2.6" height="{bh}" rx="1.2" fill="{col}" fill-opacity="{op}"/>')
    svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 15">' + "".join(bars) + '</svg>'
    return svg_pixbuf(svg, 18, 15)

def parse_routes(raw_text):
    parsed = None
    text = (raw_text or "").strip()
    if not text:
        return [], False
    try:
        parsed = json.loads(text)
    except Exception:
        for line in reversed(text.splitlines()):
            s = line.strip()
            if s.startswith("{") or s.startswith("["):
                try:
                    parsed = json.loads(s)
                    break
                except Exception:
                    pass
        if parsed is None:
            idx = text.find("{")
            if idx >= 0:
                try:
                    parsed = json.loads(text[idx:])
                except Exception:
                    return [], False
            else:
                return [], False
    items = parsed if isinstance(parsed, list) else (parsed.get("routes") or parsed.get("servers") or parsed.get("data") or [])
    if not isinstance(items, list):
        return [], False
    routes = []
    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("server") or item.get("entry") or "").strip()
        if not name:
            continue
        country = extract_country(name, item.get("country") or item.get("exitCountry") or item.get("countryCode") or "")
        city = str(item.get("city") or "").strip()
        ping = None
        for k in ("pingMs", "ping_ms", "latencyMs", "latency_ms", "rttMs", "rtt_ms", "ping", "latency"):
            v = item.get(k)
            if isinstance(v, (int, float)) and v > 0:
                ping = int(round(v))
                break
        load = None
        for k in ("load", "serverLoad", "server_load", "score"):
            v = item.get(k)
            if isinstance(v, (int, float)) and v >= 0:
                load = int(round(v))
                break
        routes.append({"name": name, "country": country, "city": city, "pingMs": ping, "load": load})
    with_ping = [r for r in routes if r["pingMs"] is not None]
    if with_ping:
        with_ping.sort(key=lambda r: (r["pingMs"], r["load"] if r["load"] is not None else 999, r["name"]))
        return with_ping, True
    routes.sort(key=lambda r: (r["load"] if r["load"] is not None else 999, r["name"]))
    return routes, False

if len(sys.argv) >= 3 and sys.argv[1] == "--render-sample":
    out_skel = sys.argv[2]
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, 520, 560)
    cr = cairo.Context(surf)
    cr.set_source_rgb(0.067, 0.071, 0.078)
    cr.rectangle(0, 0, 520, 560); cr.fill()
    rrect(cr, 12, 12, 496, 536, 14)
    cr.set_source_rgb(0.118, 0.122, 0.133); cr.fill_preserve()
    cr.set_source_rgb(0.180, 0.188, 0.208); cr.set_line_width(1.0); cr.stroke()
    cr.save(); cr.translate(12, 14)
    draw_manual_header(cr, 496, 46, "MANUAL", "...")
    cr.restore()
    cr.save(); cr.translate(28, 72)
    draw_skeleton_cards(cr, 464, 460, 1.1)
    cr.restore()
    surf.write_to_png(out_skel)
    sys.exit(0)

FEED_PATH = sys.argv[1]
provider = Gtk.CssProvider()
provider.load_from_data(CSS.encode("utf-8"))
Gtk.StyleContext.add_provider_for_screen(
    Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
)

win = Gtk.Window(title="Servidores Proton — GoLiveBypass by PDL")
win.get_style_context().add_class("golive-manual-win")
win.set_default_size(520, 560)
win.set_resizable(False)
win.set_position(Gtk.WindowPosition.CENTER)
win.set_keep_above(True)
win.set_decorated(False)
win.set_border_width(12)

shell = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
shell.get_style_context().add_class("golive-manual-shell")
shell.set_border_width(14)
win.add(shell)

hdr_overlay = Gtk.Overlay()
hdr_canvas = Gtk.DrawingArea()
hdr_canvas.set_size_request(468, 40)
hdr_overlay.add(hdr_canvas)

close_btn = Gtk.Button()
close_btn.get_style_context().add_class("golive-icon-close")
close_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e3e5e8" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
close_btn.set_image(Gtk.Image.new_from_pixbuf(svg_pixbuf(close_svg, 14, 14)))
close_btn.set_halign(Gtk.Align.END)
close_btn.set_valign(Gtk.Align.CENTER)
close_btn.set_margin_end(2)
hdr_overlay.add_overlay(close_btn)

hdr_ev = Gtk.EventBox()
hdr_ev.add(hdr_overlay)
hdr_ev.set_above_child(False)
def on_hdr_press(_w, ev):
    if ev.button == 1:
        win.begin_move_drag(ev.button, int(ev.x_root), int(ev.y_root), ev.time)
hdr_ev.connect("button-press-event", on_hdr_press)
shell.pack_start(hdr_ev, False, False, 0)

body_stack = Gtk.Stack()
body_stack.set_transition_type(Gtk.StackTransitionType.CROSSFADE)
body_stack.set_transition_duration(160)

skel_canvas = Gtk.DrawingArea()
skel_canvas.set_size_request(468, 446)
body_stack.add_named(skel_canvas, "skeleton")

loaded_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
search_entry = Gtk.Entry()
search_entry.set_placeholder_text("Buscar servidor ou país (US, NL, JP)...")
search_entry.get_style_context().add_class("golive-input")
search_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#949ba4" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
search_entry.set_icon_from_pixbuf(Gtk.EntryIconPosition.PRIMARY, svg_pixbuf(search_svg, 15, 15))
loaded_box.pack_start(search_entry, False, False, 0)

chips_scroll = Gtk.ScrolledWindow()
chips_scroll.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.NEVER)
chips_scroll.get_style_context().add_class("golive-list-scroll")
chips_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
chips_scroll.add(chips_box)
loaded_box.pack_start(chips_scroll, False, False, 0)

list_scroll = Gtk.ScrolledWindow()
list_scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
list_scroll.get_style_context().add_class("golive-list-scroll")
cards_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
list_scroll.add(cards_box)
loaded_box.pack_start(list_scroll, True, True, 0)

body_stack.add_named(loaded_box, "loaded")
shell.pack_start(body_stack, True, True, 0)

state = {"done": False, "loaded": False, "routes": [], "visible_count": 0, "ping_filtered": False, "country_filter": "ALL", "selected": None, "error": ""}
start_t = time.monotonic()

def on_hdr_draw(_w, cr):
    alloc = hdr_canvas.get_allocation()
    if not state["loaded"]:
        cnt = "..."
    elif state["error"]:
        cnt = "ERR"
    else:
        cnt = f"{state['visible_count']}/{len(state['routes'])}" if state["visible_count"] != len(state["routes"]) else str(len(state["routes"]))
    draw_manual_header(cr, alloc.width, alloc.height, "MANUAL", cnt)
    return True

def on_skel_draw(_w, cr):
    alloc = skel_canvas.get_allocation()
    draw_skeleton_cards(cr, alloc.width, alloc.height, time.monotonic() - start_t)
    return True

def clear_box(box):
    for child in box.get_children():
        box.remove(child)

def render_chips():
    clear_box(chips_box)
    counts = {}
    for r in state["routes"]:
        c = r["country"] or "OUTRO"
        counts[c] = counts.get(c, 0) + 1
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    entries = [("ALL", f"{len(state['routes'])}")] + [(c, f"{c} · {n}") for c, n in ordered]
    for code, label in entries:
        b = Gtk.Button()
        b.get_style_context().add_class("golive-chip-active" if state["country_filter"] == code else "golive-chip")
        h = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=5)
        if code != "ALL" and code != "OUTRO":
            h.pack_start(Gtk.Image.new_from_pixbuf(make_flag_pixbuf(code, 16, 11)), False, False, 0)
        lbl = Gtk.Label(label=label if code != "ALL" else f"Todos · {label}")
        h.pack_start(lbl, False, False, 0)
        b.add(h)
        def on_chip(_btn, c=code):
            state["country_filter"] = c
            render_chips()
            render_cards()
        b.connect("clicked", on_chip)
        chips_box.pack_start(b, False, False, 0)
    chips_box.show_all()

CHEVRON_PB = svg_pixbuf('<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#72767d" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>', 14, 14)

def render_cards():
    clear_box(cards_box)
    if state["error"]:
        err = Gtk.Label(label=state["error"])
        err.set_line_wrap(True)
        err.get_style_context().add_class("golive-subtitle")
        err.set_margin_top(24)
        cards_box.pack_start(err, False, False, 0)
        cards_box.show_all()
        hdr_canvas.queue_draw()
        return

    q = search_entry.get_text().strip().lower()
    cf = state["country_filter"]
    filtered = []
    for r in state["routes"]:
        c = r["country"] or "OUTRO"
        if cf != "ALL" and c != cf:
            continue
        cname = COUNTRY_NAMES.get(c, c).lower()
        if q and q not in r["name"].lower() and q not in c.lower() and q not in cname and q not in (r.get("city") or "").lower():
            continue
        filtered.append(r)

    state["visible_count"] = len(filtered)
    hdr_canvas.queue_draw()

    if not filtered:
        empty = Gtk.Label(label="0 servidores")
        empty.get_style_context().add_class("golive-subtitle")
        empty.set_margin_top(24)
        cards_box.pack_start(empty, False, False, 0)
        cards_box.show_all()
        return

    for r in filtered[:60]:
        btn = Gtk.Button()
        btn.get_style_context().add_class("golive-server-card")
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)

        row.pack_start(Gtk.Image.new_from_pixbuf(make_flag_pixbuf(r["country"], 32, 23)), False, False, 0)

        mid = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
        name_lbl = Gtk.Label(label=r["name"])
        name_lbl.set_xalign(0.0)
        name_lbl.get_style_context().add_class("golive-server-name")
        c = r["country"] or "??"
        cname = COUNTRY_NAMES.get(c, c)
        city_txt = f" · {r['city']}" if r.get("city") else ""
        load_txt = f" · {r['load']}%" if r["load"] is not None else ""
        meta_lbl = Gtk.Label(label=f"{cname} ({c}){city_txt}{load_txt}")
        meta_lbl.set_xalign(0.0)
        meta_lbl.get_style_context().add_class("golive-server-meta")
        mid.pack_start(name_lbl, False, False, 0)
        mid.pack_start(meta_lbl, False, False, 0)
        row.pack_start(mid, True, True, 0)

        right_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        ping = r["pingMs"]
        right_box.pack_start(Gtk.Image.new_from_pixbuf(signal_svg_pixbuf(ping)), False, False, 0)
        if ping is not None:
            pill = Gtk.Label(label=f"{ping} ms")
            cls = "golive-pill-good" if ping < 100 else ("golive-pill-warn" if ping <= 180 else "golive-pill-bad")
        else:
            pill = Gtk.Label(label=f"{r['load']}%" if r["load"] is not None else "OK")
            cls = "golive-pill-neutral"
        pill.get_style_context().add_class(cls)
        right_box.pack_start(pill, False, False, 0)
        right_box.pack_start(Gtk.Image.new_from_pixbuf(CHEVRON_PB), False, False, 0)
        row.pack_start(right_box, False, False, 0)

        btn.add(row)
        def on_pick(_b, route=r):
            state["selected"] = route
            state["done"] = True
            Gtk.main_quit()
        btn.connect("clicked", on_pick)
        cards_box.pack_start(btn, False, False, 0)
    cards_box.show_all()

def skel_tick():
    if state["loaded"] or state["done"]:
        return False
    skel_canvas.queue_draw()
    return True

def poll_feed():
    if state["done"]:
        return False
    if not os.path.exists(FEED_PATH):
        return True
    try:
        with open(FEED_PATH, "r", encoding="utf-8") as f:
            payload = json.load(f)
    except Exception:
        return True
    if not payload.get("ready"):
        return True
    state["loaded"] = True
    if not payload.get("ok"):
        state["error"] = str(payload.get("error") or "Falha ao listar servidores Proton.")
        body_stack.set_visible_child_name("loaded")
        render_cards()
        return False
    routes, ping_filtered = parse_routes(payload.get("data") or "")
    state["routes"] = routes
    state["ping_filtered"] = ping_filtered
    body_stack.set_visible_child_name("loaded")
    render_chips()
    render_cards()
    return False

def abort(*_):
    state["done"] = True
    Gtk.main_quit()

hdr_canvas.connect("draw", on_hdr_draw)
skel_canvas.connect("draw", on_skel_draw)
search_entry.connect("changed", lambda *_: render_cards() if state["loaded"] else None)
close_btn.connect("clicked", abort)
win.connect("delete-event", lambda *_: (abort(), True)[1])
win.connect("key-press-event", lambda _w, e: (abort(), True)[1] if e.keyval == Gdk.KEY_Escape else False)

win.show_all()
body_stack.set_visible_child_name("skeleton")
GLib.timeout_add(33, skel_tick)
GLib.timeout_add(80, poll_feed)
Gtk.main()

sel = state["selected"]
if not sel:
    sys.exit(10)
ping_s = "" if sel["pingMs"] is None else str(sel["pingMs"])
load_s = "" if sel["load"] is None else str(sel["load"])
sys.stdout.write(f"{sel['name']}\x1f{sel['country']}\x1f{ping_s}\x1f{load_s}")
sys.stdout.flush()
"####;
    tmpl
        .replace("__SHARED_FLAGS__", SHARED_FLAGS_PY)
        .replace("__CSS_BASE__", GTK_DARK_CSS)
        .replace("__CSS_PICKER__", GTK_SERVER_PICKER_CSS)
}

#[cfg(not(target_os = "windows"))]
fn run_gtk_server_picker(feed_path: &std::path::Path) -> Result<ServerPickerResult, String> {
    let py = build_gtk_server_picker_python();

    let feed_arg = feed_path.to_string_lossy().into_owned();
    let out = Command::new("python3")
        .args(["-I", "-c", &py, &feed_arg])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Falha ao abrir janela GTK: {e}"))?;

    if !out.status.success() {
        let code = out.status.code();
        if code == Some(2) {
            return Err("gtk_unavailable".into());
        }
        if code == Some(10) || String::from_utf8_lossy(&out.stderr).trim().is_empty() {
            return Ok(ServerPickerResult {
                cancelled: true,
                server: String::new(),
                country: String::new(),
                ping_ms: None,
                load: None,
            });
        }
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("Falha no seletor GTK: {err}"));
    }

    let raw = String::from_utf8_lossy(&out.stdout);
    let parts: Vec<&str> = raw.trim_end_matches(['\r', '\n']).split('\x1f').collect();
    let server = parts.first().copied().unwrap_or("").trim().to_string();
    let country = parts.get(1).copied().unwrap_or("").trim().to_string();
    let ping_ms = parts.get(2).and_then(|s| s.trim().parse::<u32>().ok());
    let load = parts.get(3).and_then(|s| s.trim().parse::<u32>().ok());
    Ok(ServerPickerResult {
        cancelled: server.is_empty(),
        server,
        country,
        ping_ms,
        load,
    })
}

pub fn prompt_server_picker(
    data_dir: &std::path::Path,
    username: &str,
    free_only: bool,
    country: &str,
) -> Result<String, String> {
    let feed_path = data_dir.join(format!("server-picker-feed-{}.json", std::process::id()));
    let feed_tmp = data_dir.join(format!("server-picker-feed-{}.json.tmp", std::process::id()));
    let _ = std::fs::remove_file(&feed_path);
    let _ = std::fs::remove_file(&feed_tmp);

    let dir = data_dir.to_path_buf();
    let user = username.to_string();
    let country_owned = country.to_string();
    let feed_for_thread = feed_path.clone();
    let tmp_for_thread = feed_tmp.clone();
    std::thread::spawn(move || {
        let json_payload = match crate::proton::proton_routes(&dir, &user, free_only, &country_owned) {
            Ok(raw) => format!("{{\"ready\":true,\"ok\":true,\"data\":{}}}", json_escape(&raw)),
            Err(err) => format!("{{\"ready\":true,\"ok\":false,\"error\":{}}}", json_escape(&err)),
        };
        if std::fs::write(&tmp_for_thread, json_payload.as_bytes()).is_ok() {
            let _ = std::fs::rename(&tmp_for_thread, &feed_for_thread);
        }
    });

    #[cfg(not(target_os = "windows"))]
    let res = run_gtk_server_picker(&feed_path);
    #[cfg(target_os = "windows")]
    let res = run_windows_server_picker(&feed_path);

    let _ = std::fs::remove_file(&feed_path);
    let _ = std::fs::remove_file(&feed_tmp);
    res.map(|r| server_picker_to_json(&r))
}

#[cfg(target_os = "windows")]
fn run_windows_server_picker(feed_path: &std::path::Path) -> Result<ServerPickerResult, String> {
    let feed_escaped = feed_path.to_string_lossy().replace('\'', "''");
    let ps = format!(
        r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bg = [System.Drawing.Color]::FromArgb(17,18,20)
$cardBg = [System.Drawing.Color]::FromArgb(30,31,34)
$skelBg = [System.Drawing.Color]::FromArgb(43,45,49)
$fg = [System.Drawing.Color]::FromArgb(242,243,245)
$muted = [System.Drawing.Color]::FromArgb(148,155,164)
$accent = [System.Drawing.Color]::FromArgb(88,101,242)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Servidores Proton — GoLiveBypass by PDL'
$f.Size = New-Object System.Drawing.Size(500, 540)
$f.StartPosition = 'CenterScreen'; $f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false
$f.BackColor = $bg; $f.ForeColor = $fg; $f.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$h = New-Object System.Windows.Forms.Label; $h.Text = 'Selecionar servidor Proton'; $h.Font = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold); $h.Location = '18,14'; $h.AutoSize = $true
$s = New-Object System.Windows.Forms.Label; $s.Text = 'Medindo latência das rotas disponíveis...'; $s.ForeColor = $muted; $s.Location = '18,40'; $s.AutoSize = $true
$panel = New-Object System.Windows.Forms.FlowLayoutPanel; $panel.Location = '18,74'; $panel.Size = '448,370'; $panel.AutoScroll = $true; $panel.FlowDirection = 'TopDown'; $panel.WrapContents = $false
for ($i=0; $i -lt 5; $i++) {{
  $sk = New-Object System.Windows.Forms.Panel; $sk.Size = '422,56'; $sk.BackColor = $skelBg; $sk.Margin = '0,0,0,8'
  $panel.Controls.Add($sk)
}}
$ca = New-Object System.Windows.Forms.Button; $ca.Text = 'Cancelar'; $ca.Location = '378,456'; $ca.Size = '88,32'; $ca.FlatStyle = 'Flat'; $ca.BackColor = $skelBg; $ca.ForeColor = $fg; $ca.FlatAppearance.BorderSize = 0; $ca.DialogResult = 'Cancel'
$f.CancelButton = $ca
$f.Controls.AddRange(@($h,$s,$panel,$ca))
$script:chosen = $null
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 150
$timer.Add_Tick({{
  $fp = '{feed_escaped}'
  if (-not (Test-Path $fp)) {{ return }}
  try {{ $payload = Get-Content -Raw -Path $fp | ConvertFrom-Json }} catch {{ return }}
  if (-not $payload.ready) {{ return }}
  $timer.Stop()
  $panel.Controls.Clear()
  if (-not $payload.ok) {{ $s.Text = [string]$payload.error; return }}
  $parsed = $payload.data | ConvertFrom-Json
  $items = if ($parsed -is [System.Array]) {{ $parsed }} elseif ($parsed.routes) {{ $parsed.routes }} elseif ($parsed.servers) {{ $parsed.servers }} else {{ @() }}
  $s.Text = "$($items.Count) servidores disponíveis · clique para selecionar"
  foreach ($r in ($items | Select-Object -First 40)) {{
    $n = [string]$r.name; $p = [string]$r.pingMs; $l = [string]$r.load
    $b = New-Object System.Windows.Forms.Button; $b.Size = '422,54'; $b.FlatStyle = 'Flat'; $b.BackColor = $cardBg; $b.ForeColor = $fg; $b.TextAlign = 'MiddleLeft'; $b.Margin = '0,0,0,8'
    $b.Text = "$n   |   Ping: $(if($p){{$p+' ms'}}else{{'-'}})   |   Carga: $(if($l){{$l+'%'}}else{{'-'}})"
    $b.Tag = "$n`u001f$([string]$r.country)`u001f$p`u001f$l"
    $b.Add_Click({{ $script:chosen = $this.Tag; $f.DialogResult = 'OK'; $f.Close() }})
    $panel.Controls.Add($b)
  }}
}})
$timer.Start()
if ($f.ShowDialog() -eq 'OK' -and $script:chosen) {{ [Console]::Out.Write($script:chosen) }} else {{ exit 1 }}
"#
    );
    match run_windows_form(&ps) {
        Ok(raw) => {
            let parts: Vec<&str> = raw.trim_end_matches(['\r', '\n']).split('\x1f').collect();
            let server = parts.first().copied().unwrap_or("").trim().to_string();
            let country = parts.get(1).copied().unwrap_or("").trim().to_string();
            let ping_ms = parts.get(2).and_then(|s| s.trim().parse::<u32>().ok());
            let load = parts.get(3).and_then(|s| s.trim().parse::<u32>().ok());
            Ok(ServerPickerResult {
                cancelled: server.is_empty(),
                server,
                country,
                ping_ms,
                load,
            })
        }
        Err(_) => Ok(ServerPickerResult {
            cancelled: true,
            server: String::new(),
            country: String::new(),
            ping_ms: None,
            load: None,
        }),
    }
}

#[cfg(not(target_os = "windows"))]
pub fn build_gtk_auto_progress_python() -> String {
    let tmpl = r####"
import cairo, json, math, os, re, sys, time
try:
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import Gtk, Gdk, GLib, GdkPixbuf
except Exception:
    if len(sys.argv) > 1 and sys.argv[1] == "--render-sample":
        pass
    else:
        sys.exit(2)

__SHARED_FLAGS__

STAGE_ORDER = {"ping": 0, "preparing": 1, "testing": 2, "finalizing": 3}

def rrect(cr, x, y, w, h, r):
    r = max(0.0, min(r, w / 2.0, h / 2.0))
    cr.new_sub_path()
    cr.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    cr.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    cr.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    cr.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    cr.close_path()

def paint_shimmer_box(cr, x, y, w, h, r, t):
    cr.save()
    rrect(cr, x, y, w, h, r)
    cr.clip()
    phase = ((t * 0.75) % 1.8) - 0.4
    g = cairo.LinearGradient(x - w * 0.25, y, x + w * 1.25, y + h * 0.3)
    p0 = max(0.0, min(1.0, phase - 0.25))
    p1 = max(p0, min(1.0, phase))
    p2 = max(p1, min(1.0, phase + 0.25))
    g.add_color_stop_rgb(0.0, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(p0, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(p1, 0.235, 0.255, 0.329)
    g.add_color_stop_rgb(p2, 0.145, 0.153, 0.173)
    g.add_color_stop_rgb(1.0, 0.145, 0.153, 0.173)
    cr.set_source(g)
    cr.rectangle(x, y, w, h)
    cr.fill()
    cr.restore()

def paint_flag(cr, code, x, y, w, h, radius=5.0):
    cr.save()
    rrect(cr, x, y, w, h, radius)
    cr.clip()
    try:
        pb = make_flag_pixbuf(code, int(w), int(h))
        Gdk.cairo_set_source_pixbuf(cr, pb, x, y)
        cr.paint()
    except Exception:
        cr.set_source_rgb(0.17, 0.18, 0.21)
        cr.rectangle(x, y, w, h)
        cr.fill()
    cr.restore()
    cr.save()
    rrect(cr, x, y, w, h, radius)
    cr.set_source_rgba(1, 1, 1, 0.14)
    cr.set_line_width(1.0)
    cr.stroke()
    cr.restore()

def draw_check_badge(cr, cx, cy, rad, rgb=(0.137, 0.647, 0.353)):
    cr.save()
    cr.new_sub_path()
    cr.arc(cx, cy, rad, 0, 2 * math.pi)
    cr.set_source_rgb(*rgb)
    cr.fill()
    cr.set_source_rgb(1, 1, 1)
    cr.set_line_width(max(1.8, rad * 0.22))
    cr.set_line_cap(cairo.LINE_CAP_ROUND)
    cr.set_line_join(cairo.LINE_JOIN_ROUND)
    cr.move_to(cx - rad * 0.42, cy + rad * 0.02)
    cr.line_to(cx - rad * 0.10, cy + rad * 0.34)
    cr.line_to(cx + rad * 0.46, cy - rad * 0.28)
    cr.stroke()
    cr.restore()

def draw_cross_badge(cr, cx, cy, rad):
    cr.save()
    cr.new_sub_path()
    cr.arc(cx, cy, rad, 0, 2 * math.pi)
    cr.set_source_rgba(0.949, 0.247, 0.263, 0.20)
    cr.fill()
    cr.set_source_rgb(0.949, 0.247, 0.263)
    cr.set_line_width(1.8)
    cr.set_line_cap(cairo.LINE_CAP_ROUND)
    d = rad * 0.40
    cr.move_to(cx - d, cy - d); cr.line_to(cx + d, cy + d)
    cr.move_to(cx + d, cy - d); cr.line_to(cx - d, cy + d)
    cr.stroke()
    cr.restore()

def draw_spinner(cr, cx, cy, rad, t, rgb=(0.345, 0.396, 0.949)):
    cr.save()
    cr.new_sub_path()
    cr.arc(cx, cy, rad, 0, 2 * math.pi)
    cr.set_source_rgba(*rgb, 0.22)
    cr.set_line_width(2.2)
    cr.stroke()
    a0 = (t * 4.8) % (2 * math.pi)
    cr.new_sub_path()
    cr.arc(cx, cy, rad, a0, a0 + math.pi * 1.15)
    cr.set_source_rgb(*rgb)
    cr.set_line_width(2.4)
    cr.set_line_cap(cairo.LINE_CAP_ROUND)
    cr.stroke()
    cr.restore()

def draw_stage_icon(cr, kind, cx, cy, active, done, t):
    if done:
        col = (0.137, 0.647, 0.353)
    elif active:
        col = (0.455, 0.506, 0.988)
    else:
        col = (0.580, 0.608, 0.643)

    cr.save()
    cr.set_line_cap(cairo.LINE_CAP_ROUND)
    cr.set_line_join(cairo.LINE_JOIN_ROUND)
    if kind == "ping":
        # SVG Radar / Pulse waves
        cr.arc(cx, cy + 4, 3.0, 0, 2 * math.pi)
        cr.set_source_rgb(*col)
        cr.fill()
        for idx, rad in enumerate((8.5, 14.0)):
            pulse = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(t * 4.5 - idx * 1.1)) if active else (0.95 if done else 0.45)
            cr.set_source_rgba(col[0], col[1], col[2], pulse)
            cr.set_line_width(2.0)
            cr.arc(cx, cy + 4, rad, -math.pi * 0.80, -math.pi * 0.20)
            cr.stroke()
        if active:
            sweep = -math.pi * 0.5 + 0.55 * math.sin(t * 3.0)
            cr.set_source_rgba(0.345, 0.396, 0.949, 0.9)
            cr.set_line_width(1.8)
            cr.move_to(cx, cy + 4)
            cr.line_to(cx + math.cos(sweep) * 14.0, cy + 4 + math.sin(sweep) * 14.0)
            cr.stroke()
    elif kind == "preparing":
        # SVG Shield + Lock/Key handshake
        cr.move_to(cx, cy - 13)
        cr.line_to(cx + 11, cy - 8)
        cr.curve_to(cx + 11, cy + 2, cx + 6, cy + 10, cx, cy + 14)
        cr.curve_to(cx - 6, cy + 10, cx - 11, cy + 2, cx - 11, cy - 8)
        cr.close_path()
        cr.set_source_rgba(col[0], col[1], col[2], 0.16 if (active or done) else 0.08)
        cr.fill_preserve()
        cr.set_source_rgb(*col)
        cr.set_line_width(2.0)
        cr.stroke()
        if active:
            a0 = (t * 4.0) % (2 * math.pi)
            cr.set_source_rgba(0.345, 0.396, 0.949, 0.9)
            cr.set_line_width(1.8)
            cr.arc(cx, cy, 17.5, a0, a0 + math.pi * 0.9)
            cr.stroke()
        # Shield inner pulse dot
        cr.arc(cx, cy, 2.8, 0, 2 * math.pi)
        cr.set_source_rgb(*col)
        cr.fill()
    elif kind == "testing":
        # SVG Dual Arrows + Live Equalizer Bars
        bars = [-9, -3, 3, 9]
        for i, bx in enumerate(bars):
            amp = (0.35 + 0.65 * abs(math.sin(t * 5.2 + i * 0.85))) if active else (0.85 if done else 0.35)
            bh = 4.0 + amp * 12.0
            cr.set_source_rgba(col[0], col[1], col[2], 0.95 if (active or done) else 0.45)
            rrect(cr, cx + bx - 2.0, cy + 14 - bh, 4.0, bh, 2.0)
            cr.fill()
        # Down / Up tiny speed chevrons top
        cr.set_source_rgb(*col)
        cr.set_line_width(1.9)
        cr.move_to(cx - 8, cy - 13); cr.line_to(cx - 5, cy - 9.5); cr.line_to(cx - 2, cy - 13)
        cr.move_to(cx + 2, cy - 9.5); cr.line_to(cx + 5, cy - 13); cr.line_to(cx + 8, cy - 9.5)
        cr.stroke()
    elif kind == "finalizing":
        # SVG Route Crown / Star Check
        cr.arc(cx, cy, 12.5, 0, 2 * math.pi)
        cr.set_source_rgba(col[0], col[1], col[2], 0.18 if (active or done) else 0.08)
        cr.fill_preserve()
        cr.set_source_rgb(*col)
        cr.set_line_width(2.0)
        cr.stroke()
        if done or active:
            cr.set_source_rgb(*col)
            cr.set_line_width(2.4)
            cr.move_to(cx - 5, cy + 0.5)
            cr.line_to(cx - 1.2, cy + 4.5)
            cr.line_to(cx + 6.0, cy - 4.0)
            cr.stroke()
        else:
            cr.arc(cx, cy, 3.0, 0, 2 * math.pi)
            cr.set_source_rgba(col[0], col[1], col[2], 0.45)
            cr.fill()
    cr.restore()

def draw_signal_bars(cr, x, y, ping_ms):
    if ping_ms is not None and ping_ms > 0:
        if ping_ms < 95:
            col = (0.137, 0.647, 0.353); active_n = 4
        elif ping_ms <= 170:
            col = (0.941, 0.698, 0.196); active_n = 3
        else:
            col = (0.949, 0.247, 0.263); active_n = 2
    else:
        col = (0.580, 0.608, 0.643); active_n = 0
    for i in range(4):
        bh = 4.0 + i * 2.8
        cr.set_source_rgba(col[0], col[1], col[2], 1.0 if i < active_n else 0.25)
        rrect(cr, x + i * 4.2, y + 12.5 - bh, 2.6, bh, 1.2)
        cr.fill()
    return col

def render_auto_scene(cr, w, h, st, t):
    # Base canvas
    cr.set_source_rgb(0.067, 0.071, 0.078) # #111214
    cr.rectangle(0, 0, w, h)
    cr.fill()

    # Outer main card
    rrect(cr, 12, 12, w - 24, h - 24, 14)
    cr.set_source_rgb(0.118, 0.122, 0.133) # #1e1f22
    cr.fill_preserve()
    cr.set_source_rgb(0.180, 0.188, 0.208) # #2e3035
    cr.set_line_width(1.0)
    cr.stroke()

    # Top header emblem (SVG Shield + AUTO chip + numeric counter)
    # Left brand shield vector
    cr.save()
    bx, by = 36, 36
    cr.move_to(bx, by - 11)
    cr.line_to(bx + 9, by - 7)
    cr.curve_to(bx + 9, by + 2, bx + 5, by + 8, bx, by + 11)
    cr.curve_to(bx - 5, by + 8, bx - 9, by + 2, bx - 9, by - 7)
    cr.close_path()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.22)
    cr.fill_preserve()
    cr.set_source_rgb(0.455, 0.506, 0.988)
    cr.set_line_width(1.8)
    cr.stroke()
    # Lightning bolt inside shield
    cr.move_to(bx + 1.5, by - 5.5); cr.line_to(bx - 2.5, by + 0.5); cr.line_to(bx + 0.5, by + 0.5)
    cr.line_to(bx - 1.5, by + 6.0); cr.line_to(bx + 3.0, by - 0.5); cr.line_to(bx, by - 0.5)
    cr.close_path()
    cr.set_source_rgb(1, 1, 1)
    cr.fill()
    cr.restore()

    # Compact visual badge "AUTO"
    rrect(cr, 54, 25, 48, 22, 11)
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.16)
    cr.fill_preserve()
    cr.set_source_rgba(0.345, 0.396, 0.949, 0.45)
    cr.set_line_width(1.0)
    cr.stroke()
    cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(11.0)
    cr.set_source_rgb(0.74, 0.78, 1.0)
    cr.move_to(62, 40)
    cr.show_text("AUTO")

    # Numeric counter badge on right (e.g., 3/6)
    total = int(st.get("total") or 0)
    tested = int(st.get("tested") or 0)
    cnt_txt = f"{tested}/{total}" if total > 0 else f"{tested}" if tested > 0 else "..."
    rrect(cr, w - 108, 25, 52, 22, 11)
    cr.set_source_rgb(0.169, 0.176, 0.192)
    cr.fill()
    cr.set_font_size(11.5)
    ext = cr.text_extents(cnt_txt)
    cr.set_source_rgb(0.86, 0.87, 0.89)
    cr.move_to(w - 82 - ext.width / 2.0, 40)
    cr.show_text(cnt_txt)

    # 4 Visual SVG Stage Cards + Animated Progress Connectors
    phase = st.get("phase") or "ping"
    cur_idx = STAGE_ORDER.get(phase, 0)
    is_done_ok = st.get("done") is True and st.get("ok") is True
    is_done_err = st.get("done") is True and st.get("ok") is False

    cards_x = 26
    card_w = 104.0
    gap = 16.0
    card_y = 60.0
    card_h = 74.0
    kinds = ("ping", "preparing", "testing", "finalizing")

    for i in range(3):
        tx0 = cards_x + (i + 1) * card_w + i * gap + 2
        tx1 = tx0 + gap - 4
        ty = card_y + card_h / 2.0
        cr.set_line_width(3.0)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.set_source_rgb(0.18, 0.19, 0.22)
        cr.move_to(tx0, ty); cr.line_to(tx1, ty); cr.stroke()
        if i < cur_idx or is_done_ok:
            cr.set_source_rgb(0.137, 0.647, 0.353)
            cr.move_to(tx0, ty); cr.line_to(tx1, ty); cr.stroke()
        elif i == cur_idx:
            prog = 0.5 + 0.4 * math.sin(t * 3.0)
            cr.set_source_rgb(0.345, 0.396, 0.949)
            cr.move_to(tx0, ty); cr.line_to(tx0 + (tx1 - tx0) * prog, ty); cr.stroke()

    for i, kind in enumerate(kinds):
        cx0 = cards_x + i * (card_w + gap)
        st_done = is_done_ok or (i < cur_idx)
        st_act = (not is_done_ok) and (not is_done_err) and (i == cur_idx)
        rrect(cr, cx0, card_y, card_w, card_h, 12)
        if st_done:
            cr.set_source_rgba(0.137, 0.647, 0.353, 0.10)
            cr.fill_preserve()
            cr.set_source_rgba(0.137, 0.647, 0.353, 0.55)
        elif st_act:
            cr.set_source_rgb(0.102, 0.106, 0.122)
            cr.fill_preserve()
            pulse_a = 0.55 + 0.40 * (0.5 + 0.5 * math.sin(t * 4.0))
            cr.set_source_rgba(0.345, 0.396, 0.949, pulse_a)
        else:
            cr.set_source_rgb(0.094, 0.098, 0.110)
            cr.fill_preserve()
            cr.set_source_rgb(0.165, 0.173, 0.192)
        cr.set_line_width(1.4 if st_act else 1.0)
        cr.stroke()

        draw_stage_icon(cr, kind, cx0 + card_w / 2.0, card_y + card_h / 2.0, st_act, st_done, t)
        if st_done:
            draw_check_badge(cr, cx0 + card_w - 13, card_y + 13, 7.5)
        elif st_act and total > 0:
            # Tiny numeric progress pill at bottom of active stage card
            mini = f"{tested}/{total}"
            cr.set_font_size(9.5)
            mext = cr.text_extents(mini)
            cr.set_source_rgb(0.75, 0.78, 0.96)
            cr.move_to(cx0 + card_w / 2.0 - mext.width / 2.0, card_y + card_h - 6)
            cr.show_text(mini)

    # Hero Active Route Card
    hx, hy, hw, hh = 26.0, 150.0, w - 52.0, 146.0
    rrect(cr, hx, hy, hw, hh, 12)
    cr.set_source_rgb(0.094, 0.098, 0.110)
    cr.fill_preserve()
    if is_done_err:
        cr.set_source_rgba(0.949, 0.247, 0.263, 0.70)
    elif is_done_ok:
        cr.set_source_rgba(0.137, 0.647, 0.353, 0.80)
    else:
        cr.set_source_rgba(0.345, 0.396, 0.949, 0.48 + 0.32 * math.sin(t * 3.5))
    cr.set_line_width(1.4)
    cr.stroke()

    active = st.get("active")
    if is_done_err:
        draw_cross_badge(cr, hx + hw / 2.0, hy + hh / 2.0 - 12, 22)
        err_short = str(st.get("error") or "ERR")[:48]
        cr.set_font_size(12.0)
        eext = cr.text_extents(err_short)
        cr.set_source_rgb(0.95, 0.62, 0.63)
        cr.move_to(hx + hw / 2.0 - eext.width / 2.0, hy + hh / 2.0 + 30)
        cr.show_text(err_short)
    elif not active or not active.get("server"):
        # Smooth gradient shimmer while first route probe initializes
        paint_shimmer_box(cr, hx + 18, hy + 20, 56, 40, 6, t)
        paint_shimmer_box(cr, hx + 88, hy + 22, 160, 18, 6, t + 0.2)
        paint_shimmer_box(cr, hx + 88, hy + 46, 90, 12, 5, t + 0.4)
        paint_shimmer_box(cr, hx + 18, hy + 96, (hw - 56) / 3.0, 32, 8, t + 0.1)
        paint_shimmer_box(cr, hx + 28 + (hw - 56) / 3.0, hy + 96, (hw - 56) / 3.0, 32, 8, t + 0.3)
        paint_shimmer_box(cr, hx + 38 + 2 * (hw - 56) / 3.0, hy + 96, (hw - 56) / 3.0, 32, 8, t + 0.5)
    else:
        srv = active["server"]
        cc = extract_country(srv, active.get("country") or "")
        fx, fy = hx + 20, hy + 18
        if is_done_ok:
            cr.save()
            rrect(cr, fx - 4, fy - 4, 64, 48, 9)
            cr.set_source_rgba(0.137, 0.647, 0.353, 0.24)
            cr.fill()
            cr.restore()
        else:
            cr.save()
            rrect(cr, fx - 3, fy - 3, 62, 46, 8)
            cr.set_source_rgba(0.345, 0.396, 0.949, 0.22 + 0.18 * math.sin(t * 4.5))
            cr.fill()
            cr.restore()
        paint_flag(cr, cc, fx, fy, 56, 40, 6.0)

        # Server code + country code chip
        cr.set_font_size(18.0)
        cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
        cr.set_source_rgb(0.949, 0.953, 0.961)
        cr.move_to(fx + 70, fy + 20)
        cr.show_text(srv)

        if cc:
            rrect(cr, fx + 70, fy + 27, 32, 16, 8)
            cr.set_source_rgb(0.169, 0.176, 0.192)
            cr.fill()
            cr.set_font_size(10.0)
            cr.set_source_rgb(0.71, 0.73, 0.76)
            cr.move_to(fx + 78, fy + 38.5)
            cr.show_text(cc)

        # Animated Vector Tunnel Arc (App Node -> Shield -> Country Route)
        ax0, ay0 = hx + hw - 170, hy + 40
        ax1, ay1 = hx + hw - 26, hy + 40
        cxm, cym = (ax0 + ax1) / 2.0, hy + 18
        # Left client monitor icon
        rrect(cr, ax0 - 11, ay0 - 8, 16, 12, 2.5)
        cr.set_source_rgb(0.58, 0.61, 0.64)
        cr.set_line_width(1.6)
        cr.stroke()
        cr.move_to(ax0 - 6, ay0 + 6); cr.line_to(ax0, ay0 + 6); cr.stroke()
        # Bezier dashed track
        cr.save()
        cr.set_dash([4.0, 4.0], -(t * 28.0))
        cr.move_to(ax0 + 9, ay0)
        cr.curve_to(ax0 + 40, cym - 8, ax1 - 40, cym - 8, ax1 - 10, ay1)
        cr.set_source_rgba(0.137, 0.647, 0.353, 0.85) if is_done_ok else cr.set_source_rgba(0.345, 0.396, 0.949, 0.78)
        cr.set_line_width(2.0)
        cr.stroke()
        cr.restore()
        # Traveling glowing photon dot along cubic Bezier
        u = (t * 0.95) % 1.0
        om = 1.0 - u
        px0, py0 = ax0 + 9, ay0
        px1, py1 = ax0 + 40, cym - 8
        px2, py2 = ax1 - 40, cym - 8
        px3, py3 = ax1 - 10, ay1
        bx_t = (om**3)*px0 + 3*(om**2)*u*px1 + 3*om*(u**2)*px2 + (u**3)*px3
        by_t = (om**3)*py0 + 3*(om**2)*u*py1 + 3*om*(u**2)*py2 + (u**3)*py3
        cr.arc(bx_t, by_t, 5.5, 0, 2 * math.pi)
        cr.set_source_rgba(0.137, 0.647, 0.353, 0.30) if is_done_ok else cr.set_source_rgba(0.345, 0.396, 0.949, 0.30)
        cr.fill()
        cr.arc(bx_t, by_t, 2.8, 0, 2 * math.pi)
        cr.set_source_rgb(0.42, 0.92, 0.60) if is_done_ok else cr.set_source_rgb(0.75, 0.79, 1.0)
        cr.fill()

        # Right status glyph inside hero card
        if is_done_ok:
            draw_check_badge(cr, ax1, ay1, 10.0)
        else:
            draw_spinner(cr, ax1, ay1, 9.0, t)

        # Bottom 3 Visual Telemetry Meters (Ping / Down Mbps / Up Mbps)
        pill_w = (hw - 56.0) / 3.0
        pill_y = hy + 94.0
        pill_h = 36.0
        ping_v = active.get("pingMs")
        dl_v = active.get("downloadMbps")
        ul_v = active.get("uploadMbps")

        # Pill 1: Ping
        px = hx + 20.0
        rrect(cr, px, pill_y, pill_w, pill_h, 8)
        cr.set_source_rgb(0.067, 0.071, 0.078)
        cr.fill()
        p_col = draw_signal_bars(cr, px + 10, pill_y + 11, ping_v)
        ptxt = f"{int(round(ping_v))} ms" if ping_v else "— ms"
        cr.set_font_size(13.0)
        cr.set_source_rgb(*p_col) if ping_v else cr.set_source_rgb(0.58, 0.61, 0.64)
        cr.move_to(px + 34, pill_y + 23)
        cr.show_text(ptxt)

        # Pill 2: Download Mbps
        px2 = px + pill_w + 8.0
        rrect(cr, px2, pill_y, pill_w, pill_h, 8)
        cr.set_source_rgb(0.067, 0.071, 0.078)
        cr.fill()
        # Down arrow SVG
        cr.set_source_rgb(0.345, 0.396, 0.949)
        cr.set_line_width(1.9)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.move_to(px2 + 14, pill_y + 11); cr.line_to(px2 + 14, pill_y + 22)
        cr.move_to(px2 + 10, pill_y + 18); cr.line_to(px2 + 14, pill_y + 22); cr.line_to(px2 + 18, pill_y + 18)
        cr.stroke()
        dtxt = f"{dl_v:.1f}" if isinstance(dl_v, (int, float)) and dl_v > 0 else "—"
        cr.set_font_size(13.0)
        dext = cr.text_extents(dtxt)
        cr.set_source_rgb(0.95, 0.95, 0.96)
        cr.move_to(px2 + 26, pill_y + 20)
        cr.show_text(dtxt)
        cr.set_font_size(9.5)
        cr.set_source_rgb(0.58, 0.61, 0.64)
        cr.move_to(px2 + 26 + dext.width + 4, pill_y + 20)
        cr.show_text("Mbps")
        # Mini visual progress bar along pill bottom
        rrect(cr, px2 + 10, pill_y + 28, pill_w - 20, 3.0, 1.5)
        cr.set_source_rgb(0.16, 0.17, 0.20); cr.fill()
        dl_ratio = min(1.0, max(0.08, (dl_v or 0.0) / 80.0)) if (dl_v and dl_v > 0) else (0.25 + 0.2 * math.sin(t * 4.0) if not is_done_ok else 0.0)
        if dl_ratio > 0:
            rrect(cr, px2 + 10, pill_y + 28, (pill_w - 20) * dl_ratio, 3.0, 1.5)
            cr.set_source_rgb(0.137, 0.647, 0.353) if is_done_ok else cr.set_source_rgb(0.345, 0.396, 0.949)
            cr.fill()

        # Pill 3: Upload Mbps
        px3 = px2 + pill_w + 8.0
        rrect(cr, px3, pill_y, pill_w, pill_h, 8)
        cr.set_source_rgb(0.067, 0.071, 0.078)
        cr.fill()
        cr.set_source_rgb(0.137, 0.647, 0.353)
        cr.set_line_width(1.9)
        cr.move_to(px3 + 14, pill_y + 22); cr.line_to(px3 + 14, pill_y + 11)
        cr.move_to(px3 + 10, pill_y + 15); cr.line_to(px3 + 14, pill_y + 11); cr.line_to(px3 + 18, pill_y + 15)
        cr.stroke()
        utxt = f"{ul_v:.1f}" if isinstance(ul_v, (int, float)) and ul_v > 0 else "—"
        cr.set_font_size(13.0)
        uext = cr.text_extents(utxt)
        cr.set_source_rgb(0.95, 0.95, 0.96)
        cr.move_to(px3 + 26, pill_y + 20)
        cr.show_text(utxt)
        cr.set_font_size(9.5)
        cr.set_source_rgb(0.58, 0.61, 0.64)
        cr.move_to(px3 + 26 + uext.width + 4, pill_y + 20)
        cr.show_text("Mbps")
        rrect(cr, px3 + 10, pill_y + 28, pill_w - 20, 3.0, 1.5)
        cr.set_source_rgb(0.16, 0.17, 0.20); cr.fill()
        ul_ratio = min(1.0, max(0.08, (ul_v or 0.0) / 50.0)) if (ul_v and ul_v > 0) else (0.20 + 0.18 * math.cos(t * 4.0) if not is_done_ok else 0.0)
        if ul_ratio > 0:
            rrect(cr, px3 + 10, pill_y + 28, (pill_w - 20) * ul_ratio, 3.0, 1.5)
            cr.set_source_rgb(0.137, 0.647, 0.353)
            cr.fill()

    # Tested Routes 2x3 Visual Cards Grid
    hist = st.get("history") or []
    gx0 = 26.0
    gy0 = 310.0
    gw = (w - 64.0) / 2.0
    gh = 50.0
    if not hist:
        for idx in range(6):
            col_i = idx % 2
            row_i = idx // 2
            cx = gx0 + col_i * (gw + 12.0)
            cy = gy0 + row_i * (gh + 10.0)
            rrect(cr, cx, cy, gw, gh, 10)
            cr.set_source_rgb(0.094, 0.098, 0.110)
            cr.fill_preserve()
            cr.set_source_rgb(0.155, 0.162, 0.180)
            cr.set_line_width(1.0)
            cr.stroke()
            paint_shimmer_box(cr, cx + 12, cy + 15, 28, 20, 4, t + idx * 0.12)
            paint_shimmer_box(cr, cx + 50, cy + 14, 92, 11, 4, t + idx * 0.12 + 0.1)
            paint_shimmer_box(cr, cx + 50, cy + 30, 56, 8, 4, t + idx * 0.12 + 0.2)
    else:
        visible = hist[-6:]
        for idx, item in enumerate(visible):
            col_i = idx % 2
            row_i = idx // 2
            cx = gx0 + col_i * (gw + 12.0)
            cy = gy0 + row_i * (gh + 10.0)
            ist = item.get("status") or "testing"
            is_win = st.get("winner") == item.get("server")
            rrect(cr, cx, cy, gw, gh, 10)
            if is_win:
                cr.set_source_rgba(0.137, 0.647, 0.353, 0.12)
                cr.fill_preserve()
                cr.set_source_rgba(0.137, 0.647, 0.353, 0.75)
            elif ist == "testing":
                cr.set_source_rgb(0.102, 0.106, 0.122)
                cr.fill_preserve()
                cr.set_source_rgba(0.345, 0.396, 0.949, 0.70)
            elif ist == "failed":
                cr.set_source_rgb(0.094, 0.098, 0.110)
                cr.fill_preserve()
                cr.set_source_rgba(0.949, 0.247, 0.263, 0.30)
            else:
                cr.set_source_rgb(0.094, 0.098, 0.110)
                cr.fill_preserve()
                cr.set_source_rgb(0.175, 0.184, 0.204)
            cr.set_line_width(1.2 if (is_win or ist == "testing") else 1.0)
            cr.stroke()

            iname = item.get("server") or ""
            icc = extract_country(iname, item.get("country") or "")
            paint_flag(cr, icc, cx + 12, cy + 15, 28, 20, 4.0)

            cr.set_font_size(12.5)
            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
            cr.set_source_rgb(0.95, 0.95, 0.96)
            cr.move_to(cx + 48, cy + 23)
            cr.show_text(iname[:14])

            mx = cx + 48.0
            my = cy + 38.0
            cr.set_font_size(10.5)
            cr.select_font_face("Sans", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
            has_any_metric = False
            if item.get("pingMs"):
                pt = f"{int(round(item['pingMs']))} ms"
                cr.set_source_rgb(0.58, 0.61, 0.64)
                cr.move_to(mx, my)
                cr.show_text(pt)
                mx += cr.text_extents(pt).width + 8.0
                has_any_metric = True
            if isinstance(item.get("downloadMbps"), (int, float)) and item["downloadMbps"] > 0:
                # Vector down chevron
                cr.set_source_rgb(0.455, 0.506, 0.988)
                cr.set_line_width(1.5)
                cr.move_to(mx, my - 5.5); cr.line_to(mx + 3.0, my - 2.0); cr.line_to(mx + 6.0, my - 5.5); cr.stroke()
                mx += 8.5
                dt = f"{item['downloadMbps']:.1f}"
                cr.set_source_rgb(0.75, 0.77, 0.80)
                cr.move_to(mx, my)
                cr.show_text(dt)
                mx += cr.text_extents(dt).width + 7.0
                has_any_metric = True
            if isinstance(item.get("uploadMbps"), (int, float)) and item["uploadMbps"] > 0:
                # Vector up chevron
                cr.set_source_rgb(0.137, 0.647, 0.353)
                cr.set_line_width(1.5)
                cr.move_to(mx, my - 2.0); cr.line_to(mx + 3.0, my - 5.5); cr.line_to(mx + 6.0, my - 2.0); cr.stroke()
                mx += 8.5
                ut = f"{item['uploadMbps']:.1f}"
                cr.set_source_rgb(0.75, 0.77, 0.80)
                cr.move_to(mx, my)
                cr.show_text(ut)
                has_any_metric = True
            if not has_any_metric and icc:
                cr.set_source_rgb(0.58, 0.61, 0.64)
                cr.move_to(mx, my)
                cr.show_text(icc)

            sx, sy = cx + gw - 20, cy + gh / 2.0
            if ist == "testing" and not is_done_ok:
                draw_spinner(cr, sx, sy, 7.5, t + idx * 0.4)
            elif ist == "failed":
                draw_cross_badge(cr, sx, sy, 7.5)
            else:
                draw_check_badge(cr, sx, sy, 7.5)

if len(sys.argv) >= 4 and sys.argv[1] == "--render-sample":
    out1, out2 = sys.argv[2], sys.argv[3]
    for path, sample in (
        (out1, {"phase": "ping", "total": 12, "tested": 3, "succeeded": 2, "active": None, "history": [], "done": False}),
        (out2, {
            "phase": "testing", "total": 6, "tested": 4, "succeeded": 3,
            "active": {"server": "US-FREE#51", "country": "US", "pingMs": 73, "downloadMbps": 54.6, "uploadMbps": 22.8, "status": "testing"},
            "history": [
                {"server": "CA-FREE#32", "country": "CA", "pingMs": 139, "downloadMbps": 41.2, "uploadMbps": 18.1, "status": "success"},
                {"server": "NL-FREE#14", "country": "NL", "pingMs": 195, "status": "failed"},
                {"server": "MX-FREE#16", "country": "MX", "pingMs": 104, "downloadMbps": 48.9, "uploadMbps": 21.0, "status": "success"},
                {"server": "US-FREE#51", "country": "US", "pingMs": 73, "downloadMbps": 54.6, "uploadMbps": 22.8, "status": "testing"},
            ],
            "done": False,
        }),
    ):
        surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, 520, 504)
        ctx = cairo.Context(surf)
        render_auto_scene(ctx, 520, 504, sample, 1.25)
        surf.write_to_png(path)
    sys.exit(0)

FEED_PATH = sys.argv[1]
CANCEL_PATH = FEED_PATH + ".cancel"

st = {
    "phase": "ping",
    "total": 0,
    "tested": 0,
    "succeeded": 0,
    "active": None,
    "history": [],
    "winner": None,
    "done": False,
    "ok": None,
    "error": "",
    "offset": 0,
    "done_at": None,
}
hist_map = {}

def ingest_lines():
    if not os.path.exists(FEED_PATH):
        return
    try:
        with open(FEED_PATH, "r", encoding="utf-8") as f:
            f.seek(st["offset"])
            chunk = f.read()
            if chunk:
                st["offset"] = f.tell()
    except Exception:
        return
    if not chunk:
        return
    for line in chunk.splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("GOLIVE_DONE "):
            try:
                ev = json.loads(s[len("GOLIVE_DONE "):])
                st["done"] = True
                st["ok"] = bool(ev.get("ok"))
                st["error"] = str(ev.get("error") or "")
                if st["ok"]:
                    st["phase"] = "finalizing"
                    if st["active"] and st["active"].get("server"):
                        st["winner"] = st["active"]["server"]
                        if st["active"]["server"] in hist_map:
                            hist_map[st["active"]["server"]]["status"] = "success"
                if st["done_at"] is None:
                    st["done_at"] = time.monotonic()
            except Exception:
                pass
            continue
        try:
            ev = json.loads(s)
        except Exception:
            continue
        ph = ev.get("phase")
        if ph in STAGE_ORDER:
            st["phase"] = ph
        if isinstance(ev.get("total"), int):
            st["total"] = ev["total"]
        if isinstance(ev.get("tested"), int):
            st["tested"] = ev["tested"]
        if isinstance(ev.get("succeeded"), int):
            st["succeeded"] = ev["succeeded"]
        srv = str(ev.get("server") or "").strip()
        if srv:
            rec = hist_map.get(srv)
            if rec is None:
                rec = {"server": srv, "country": "", "pingMs": None, "downloadMbps": None, "uploadMbps": None, "status": "testing"}
                hist_map[srv] = rec
                st["history"].append(rec)
            if ev.get("country"):
                rec["country"] = ev["country"]
            if ev.get("pingMs"):
                rec["pingMs"] = ev["pingMs"]
            if ev.get("downloadMbps"):
                rec["downloadMbps"] = ev["downloadMbps"]
            if ev.get("uploadMbps"):
                rec["uploadMbps"] = ev["uploadMbps"]
            if ev.get("status"):
                rec["status"] = ev["status"]
            st["active"] = rec

win = Gtk.Window(title="GoLiveBypass")
win.set_default_size(520, 504)
win.set_resizable(False)
win.set_position(Gtk.WindowPosition.CENTER)
win.set_keep_above(True)
win.set_decorated(False)
rgba = win.get_screen().get_rgba_visual()
if rgba:
    win.set_visual(rgba)

overlay = Gtk.Overlay()
canvas = Gtk.DrawingArea()
canvas.set_size_request(520, 504)
overlay.add(canvas)

# Minimal SVG close button overlay in top-right corner
close_css = Gtk.CssProvider()
close_css.load_from_data(b"""
button.golive-icon-close {
  background-image: none;
  background-color: #26282e;
  border: 1px solid #383b44;
  border-radius: 999px;
  min-width: 24px;
  min-height: 24px;
  padding: 2px;
}
button.golive-icon-close:hover {
  background-color: #f23f43;
  border-color: #f23f43;
}
""")
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), close_css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

close_btn = Gtk.Button()
close_btn.get_style_context().add_class("golive-icon-close")
close_svg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e3e5e8" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
cl = GdkPixbuf.PixbufLoader.new_with_mime_type("image/svg+xml")
cl.set_size(14, 14)
cl.write(close_svg.encode("utf-8"))
cl.close()
close_btn.set_image(Gtk.Image.new_from_pixbuf(cl.get_pixbuf()))
close_btn.set_halign(Gtk.Align.END)
close_btn.set_valign(Gtk.Align.START)
close_btn.set_margin_top(23)
close_btn.set_margin_end(24)
overlay.add_overlay(close_btn)
win.add(overlay)

start_t = time.monotonic()

def on_draw(_w, cr):
    alloc = canvas.get_allocation()
    render_auto_scene(cr, alloc.width, alloc.height, st, time.monotonic() - start_t)
    return True

def on_tick():
    ingest_lines()
    canvas.queue_draw()
    if st["done_at"] is not None:
        wait_s = 0.55 if st["ok"] else 1.4
        if time.monotonic() - st["done_at"] >= wait_s:
            Gtk.main_quit()
            return False
    return True

def cancel_now(*_):
    try:
        with open(CANCEL_PATH, "w", encoding="utf-8") as cf:
            cf.write("1")
    except Exception:
        pass
    Gtk.main_quit()

canvas.connect("draw", on_draw)
close_btn.connect("clicked", cancel_now)
win.connect("delete-event", lambda *_: (cancel_now(), True)[1])
win.connect("key-press-event", lambda _w, e: (cancel_now(), True)[1] if e.keyval == Gdk.KEY_Escape else False)

win.show_all()
GLib.timeout_add(33, on_tick)
Gtk.main()
"####;
    tmpl.replace("__SHARED_FLAGS__", SHARED_FLAGS_PY)
}

pub struct AutoProgressWindow {
    pub feed_path: std::path::PathBuf,
    pub cancel_path: std::path::PathBuf,
    pub cancelled: std::sync::Arc<std::sync::atomic::AtomicBool>,
    child: Option<std::process::Child>,
    #[cfg(not(target_os = "windows"))]
    watcher: Option<std::thread::JoinHandle<()>>,
}

impl AutoProgressWindow {
    pub fn spawn(data_dir: &std::path::Path) -> Option<Self> {
        let pid = std::process::id();
        let feed_path = data_dir.join(format!("auto-progress-{pid}.jsonl"));
        let cancel_path = data_dir.join(format!("auto-progress-{pid}.jsonl.cancel"));
        let _ = std::fs::remove_file(&feed_path);
        let _ = std::fs::remove_file(&cancel_path);
        let _ = std::fs::write(&feed_path, b"");

        let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));

        #[cfg(not(target_os = "windows"))]
        {
            let py = build_gtk_auto_progress_python();
            let feed_arg = feed_path.to_string_lossy().into_owned();
            let child = Command::new("python3")
                .args(["-I", "-c", &py, &feed_arg])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .ok()?;

            let cancel_watch = cancel_path.clone();
            let flag_watch = cancelled.clone();
            let watcher = std::thread::spawn(move || {
                while !flag_watch.load(std::sync::atomic::Ordering::Relaxed) {
                    if cancel_watch.exists() {
                        flag_watch.store(true, std::sync::atomic::Ordering::Relaxed);
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(60));
                }
            });

            Some(Self {
                feed_path,
                cancel_path,
                cancelled,
                child: Some(child),
                watcher: Some(watcher),
            })
        }

        #[cfg(target_os = "windows")]
        {
            let _ = (feed_path, cancel_path, cancelled);
            None
        }
    }

    pub fn push_event_json(&self, json_line: &str) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(&self.feed_path) {
            let _ = writeln!(f, "{json_line}");
        }
    }

    pub fn finish(&mut self, ok: bool, error: &str) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(&self.feed_path) {
            let _ = writeln!(
                f,
                "GOLIVE_DONE {{\"ok\":{},\"error\":{}}}",
                if ok { "true" } else { "false" },
                json_escape(error),
            );
        }
        self.cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(mut child) = self.child.take() {
            let wait_limit = if ok { 1200 } else { 1800 };
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(wait_limit);
            while std::time::Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(40)),
                    Err(_) => break,
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for AutoProgressWindow {
    fn drop(&mut self) {
        self.cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        #[cfg(not(target_os = "windows"))]
        if let Some(w) = self.watcher.take() {
            let _ = w.join();
        }
        let _ = std::fs::remove_file(&self.feed_path);
        let _ = std::fs::remove_file(&self.cancel_path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_delimited_form_values_and_escapes_json() {
        let (t, d) = parse_delimited_pair("Bug no tunnel\x1fLinha 1\nLinha 2\n", '\x1f');
        assert_eq!(t, "Bug no tunnel");
        assert_eq!(d, "Linha 1\nLinha 2");
        let j = bug_prompt_to_json(&BugPromptResult {
            cancelled: false,
            title: t,
            description: d,
        });
        assert!(j.contains(r#""cancelled":false"#));
        assert!(j.contains(r#""title":"Bug no tunnel""#));
        assert!(j.contains(r#"Linha 1\nLinha 2"#));
    }

    #[test]
    fn server_picker_serializes_selected_and_cancelled() {
        let picked = server_picker_to_json(&ServerPickerResult {
            cancelled: false,
            server: "MX-FREE#16".into(),
            country: "MX".into(),
            ping_ms: Some(104),
            load: Some(15),
        });
        assert!(picked.contains(r#""cancelled":false"#));
        assert!(picked.contains(r#""server":"MX-FREE#16""#));
        assert!(picked.contains(r#""pingMs":104"#));
        assert!(picked.contains(r#""load":15"#));

        let cancelled = server_picker_to_json(&ServerPickerResult {
            cancelled: true,
            server: String::new(),
            country: String::new(),
            ping_ms: None,
            load: None,
        });
        assert!(cancelled.contains(r#""cancelled":true"#));
        assert!(cancelled.contains(r#""pingMs":null"#));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn gtk_server_picker_script_compiles_and_parses_prefixed_routes() {
        let py = build_gtk_server_picker_python();
        // Extrai apenas as funcoes puras parse_routes/extract_country + valida compilacao integral do script GTK.
        let checker = r#"
import ast, json, re, sys
src = sys.stdin.read()
compile(src, "<gtk_server_picker>", "exec")
tree = ast.parse(src)
keep = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in ("extract_country", "parse_routes")]
ns = {"json": json, "re": re}
exec(compile(ast.Module(body=keep, type_ignores=[]), "<helpers>", "exec"), ns)
routes, ping_filtered = ns["parse_routes"]('Using saved session (expires in 4 weeks)\n{"success":true,"routes":[{"server":"MX-FREE#16","country":"MX","city":"Mexico City","pingMs":104,"load":15},{"server":"AO#5","country":"AO","load":10}]}')
assert ping_filtered is True
assert [r["name"] for r in routes] == ["MX-FREE#16"]
assert routes[0]["city"] == "Mexico City"
empty, pf2 = ns["parse_routes"]("not json at all")
assert empty == [] and pf2 is False
"#;
        use std::io::Write;
        let mut child = Command::new("python3")
            .args(["-I", "-c", checker])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("python3 must spawn");
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(py.as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(
            out.status.success(),
            "GTK server picker script regression failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );

        let dir = std::env::temp_dir().join(format!("sunbird-manual-render-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let script_path = dir.join("manual_picker.py");
        let skel_png = dir.join("manual_skel.png");
        std::fs::write(&script_path, &py).unwrap();
        let render_out = Command::new("python3")
            .args([
                "-I",
                script_path.to_str().unwrap(),
                "--render-sample",
                skel_png.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            render_out.status.success(),
            "manual picker offscreen render failed: {}",
            String::from_utf8_lossy(&render_out.stderr)
        );
        assert!(std::fs::metadata(&skel_png).unwrap().len() > 2000);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn gtk_auto_progress_script_compiles_and_renders_offscreen() {
        let py = build_gtk_auto_progress_python();
        let dir = std::env::temp_dir().join(format!("sunbird-auto-render-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p1 = dir.join("stage1.png");
        let p2 = dir.join("stage3.png");
        let script_path = dir.join("auto_prog.py");
        std::fs::write(&script_path, &py).unwrap();

        let compile_out = Command::new("python3")
            .args(["-I", "-m", "py_compile", script_path.to_str().unwrap()])
            .output()
            .unwrap();
        assert!(
            compile_out.status.success(),
            "auto progress py_compile failed: {}",
            String::from_utf8_lossy(&compile_out.stderr)
        );

        let render_out = Command::new("python3")
            .args([
                "-I",
                script_path.to_str().unwrap(),
                "--render-sample",
                p1.to_str().unwrap(),
                p2.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            render_out.status.success(),
            "auto progress offscreen render failed: {}",
            String::from_utf8_lossy(&render_out.stderr)
        );
        assert!(std::fs::metadata(&p1).unwrap().len() > 2000);
        assert!(std::fs::metadata(&p2).unwrap().len() > 2000);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn gtk_login_and_bug_report_scripts_compile_and_build_widgets() {
        let dir = std::env::temp_dir().join(format!("sunbird-forms-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for (name, py) in [
            ("login.py", build_gtk_login_python()),
            ("bug.py", build_gtk_bug_report_python()),
        ] {
            let p = dir.join(name);
            std::fs::write(&p, &py).unwrap();
            let comp = Command::new("python3")
                .args(["-I", "-m", "py_compile", p.to_str().unwrap()])
                .output()
                .unwrap();
            assert!(comp.status.success(), "{name} py_compile failed: {}", String::from_utf8_lossy(&comp.stderr));

            let run = Command::new("python3")
                .args(["-I", p.to_str().unwrap(), GTK_DARK_CSS, "--check-only"])
                .output()
                .unwrap();
            assert!(run.status.success(), "{name} widget/SVG check failed: {}", String::from_utf8_lossy(&run.stderr));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
