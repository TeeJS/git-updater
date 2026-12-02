//! git-updater's tray program (Windows). With "Save memory while the window is closed" on,
//! this holds the tray icon and git-updater itself is not running. It starts git-updater for
//! a click, for the menu, at sign-in, and when a scheduled run is due, and does nothing else:
//! no network, no listening port, no shell, no elevation. The only program it ever starts is
//! git-updater.
//!
//!   git-updater-tray.exe [--state <file>] [--login]   show the icon (one per state file)
//!   git-updater-tray.exe [--state <file>] --stop      ask the running one to exit
#![cfg_attr(not(test), windows_subsystem = "windows")]

mod logic;

use logic::{parse_state, Fired, State};
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use std::{env, fs, ptr};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::UI::Shell::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const CLASS: &str = "TeeJS.GitUpdater.Tray";
const WM_TRAY: u32 = WM_APP + 1;
const ID_OPEN: usize = 1;
const ID_CHECK: usize = 2;
const ID_QUIT: usize = 3;
const TIMER_MS: u32 = 30 * 1000;
/// At sign-in the app is already starting; a due run is its own job then, so the tray waits
/// before it starts a second copy that would race the first.
const LOGIN_GRACE_SECS: u64 = 120;

struct Tray {
    state_file: PathBuf,
    state: State,
    fired: Fired,
    started: Instant,
    login: bool,
    taskbar_created: u32,
}

thread_local! {
    static TRAY: RefCell<Option<Tray>> = const { RefCell::new(None) };
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn read_state(file: &Path) -> Option<State> {
    fs::read_to_string(file).ok().map(|t| parse_state(&t))
}

/// The git-updater to start: the version the app last ran as, else the launcher, else the
/// one beside this program.
fn app_exe(state: &State) -> Option<PathBuf> {
    let beside = env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("git-updater.exe")));
    [Some(PathBuf::from(&state.app)), Some(PathBuf::from(&state.launcher)), beside]
        .into_iter()
        .flatten()
        .find(|p| p.is_absolute() && p.is_file())
}

fn start_app(state: &State, arg: Option<&str>) {
    let Some(exe) = app_exe(state) else { return };
    // The click that got us here may bring git-updater's window to the front.
    unsafe { AllowSetForegroundWindow(ASFW_ANY) };
    let mut cmd = Command::new(&exe);
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
    }
    cmd.args(arg).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let _ = cmd.spawn();
}

/// Is the process the app recorded still a running git-updater?
fn app_running(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut code = 0u32;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let alive = GetExitCodeProcess(h, &mut code) != 0 && code == STILL_ACTIVE as u32;
        let named = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0;
        CloseHandle(h);
        alive && named && String::from_utf16_lossy(&buf[..len as usize]).to_lowercase().ends_with("\\git-updater.exe")
    }
}

fn copy_into(dst: &mut [u16], text: &str) {
    let mut n = 0;
    for unit in text.encode_utf16().take(dst.len() - 1) {
        dst[n] = unit;
        n += 1;
    }
    dst[n] = 0;
}

unsafe fn icon_data(hwnd: HWND, tooltip: &str) -> NOTIFYICONDATAW {
    let mut d: NOTIFYICONDATAW = std::mem::zeroed();
    d.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
    d.hWnd = hwnd;
    d.uID = 1;
    d.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
    d.uCallbackMessage = WM_TRAY;
    // Resource 1 is git-updater's icon (tray.rc), at the size the notification area uses.
    d.hIcon = LoadImageW(GetModuleHandleW(ptr::null()), 1 as _, IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED) as HICON;
    copy_into(&mut d.szTip, if tooltip.is_empty() { "git-updater" } else { tooltip });
    d
}

unsafe fn show_icon(hwnd: HWND, tooltip: &str, add: bool) {
    let d = icon_data(hwnd, tooltip);
    if Shell_NotifyIconW(if add { NIM_ADD } else { NIM_MODIFY }, &d) == 0 && !add {
        Shell_NotifyIconW(NIM_ADD, &d);
    }
}

unsafe fn show_menu(hwnd: HWND, version: &str) {
    let menu = CreatePopupMenu();
    if !version.is_empty() {
        let head = wide(&format!("git-updater v{version}"));
        AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, head.as_ptr());
        AppendMenuW(menu, MF_SEPARATOR, 0, ptr::null());
    }
    AppendMenuW(menu, MF_STRING, ID_OPEN, wide("Open git-updater").as_ptr());
    AppendMenuW(menu, MF_STRING, ID_CHECK, wide("Check now").as_ptr());
    AppendMenuW(menu, MF_SEPARATOR, 0, ptr::null());
    AppendMenuW(menu, MF_STRING, ID_QUIT, wide("Quit").as_ptr());
    let mut at = POINT { x: 0, y: 0 };
    GetCursorPos(&mut at);
    // Without these two calls a tray menu does not close when you click elsewhere.
    SetForegroundWindow(hwnd);
    let picked = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, at.x, at.y, 0, hwnd, ptr::null()) as usize;
    PostMessageW(hwnd, WM_NULL, 0, 0);
    DestroyMenu(menu);
    if picked != 0 {
        PostMessageW(hwnd, WM_COMMAND, picked, 0);
    }
}

/// Re-read what the app wrote, update the tooltip, and start a scheduled run that is due.
fn tick(hwnd: HWND) {
    TRAY.with_borrow_mut(|t| {
        let Some(t) = t.as_mut() else { return };
        if let Some(s) = read_state(&t.state_file) {
            if s.tooltip != t.state.tooltip {
                unsafe { show_icon(hwnd, &s.tooltip, false) };
            }
            t.state = s;
        }
        if t.login && t.started.elapsed().as_secs() < LOGIN_GRACE_SECS {
            return;
        }
        // While git-updater runs, its own scheduler does the work.
        if !app_running(t.state.pid) && t.fired.should_start(t.state.due, now_ms()) {
            start_app(&t.state, Some("--tray-run"));
        }
    });
}

fn current_state() -> State {
    TRAY.with_borrow_mut(|t| {
        let Some(t) = t.as_mut() else { return State::default() };
        if let Some(s) = read_state(&t.state_file) {
            t.state = s;
        }
        State {
            app: t.state.app.clone(),
            launcher: t.state.launcher.clone(),
            version: t.state.version.clone(),
            tooltip: t.state.tooltip.clone(),
            pid: t.state.pid,
            due: t.state.due,
        }
    })
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_TRAY => {
            match lp as u32 {
                WM_LBUTTONUP => start_app(&current_state(), None),
                WM_RBUTTONUP | WM_CONTEXTMENU => show_menu(hwnd, &current_state().version),
                _ => {}
            }
            0
        }
        WM_COMMAND => {
            let state = current_state();
            match wp & 0xffff {
                ID_OPEN => start_app(&state, None),
                ID_CHECK => start_app(&state, Some("--tray-check")),
                ID_QUIT => {
                    // Quit means all of git-updater, as it does without this program.
                    if app_running(state.pid) {
                        start_app(&state, Some("--quit"));
                    }
                    DestroyWindow(hwnd);
                }
                _ => {}
            }
            0
        }
        WM_TIMER => {
            tick(hwnd);
            0
        }
        WM_CLOSE => {
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            let d = icon_data(hwnd, "");
            Shell_NotifyIconW(NIM_DELETE, &d);
            PostQuitMessage(0);
            0
        }
        _ => {
            // Explorer restarted: its notification area is empty, so put the icon back.
            let again = TRAY.with_borrow(|t| t.as_ref().filter(|t| t.taskbar_created == msg).map(|t| t.state.tooltip.clone()));
            if let Some(tooltip) = again {
                show_icon(hwnd, &tooltip, true);
                return 0;
            }
            DefWindowProcW(hwnd, msg, wp, lp)
        }
    }
}

/// FNV-1a of the state file's path: one tray per state file, so a second set of settings
/// (a test) does not collide with the real one.
fn key_of(path: &Path) -> String {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for b in path.to_string_lossy().to_lowercase().bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let state_file = args
        .iter()
        .position(|a| a == "--state")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .or_else(|| env::var_os("APPDATA").map(|d| PathBuf::from(d).join("git-updater").join("tray.txt")));
    let Some(state_file) = state_file else { return };
    let key = key_of(&state_file);
    let class = wide(CLASS);
    let title = wide(&key);
    let login = args.iter().any(|a| a == "--login");

    unsafe {
        if args.iter().any(|a| a == "--stop") {
            let other = FindWindowW(class.as_ptr(), title.as_ptr());
            if !other.is_null() {
                let mut pid = 0u32;
                GetWindowThreadProcessId(other, &mut pid);
                let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
                PostMessageW(other, WM_CLOSE, 0, 0);
                // Waits for the process to be gone, so its file can be replaced next.
                if !process.is_null() {
                    WaitForSingleObject(process, 5000);
                    CloseHandle(process);
                }
            }
            return;
        }

        let mutex_name = wide(&format!("Local\\{CLASS}.{key}"));
        let mutex = CreateMutexW(ptr::null(), 0, mutex_name.as_ptr());
        if mutex.is_null() || GetLastError() == ERROR_ALREADY_EXISTS {
            return;
        }

        let state = read_state(&state_file).unwrap_or_default();
        if login {
            start_app(&state, Some("--auto-start"));
        }

        let instance = GetModuleHandleW(ptr::null());
        let mut wc: WNDCLASSW = std::mem::zeroed();
        wc.lpfnWndProc = Some(wndproc);
        wc.hInstance = instance;
        wc.lpszClassName = class.as_ptr();
        RegisterClassW(&wc);
        let tooltip = state.tooltip.clone();
        TRAY.with_borrow_mut(|t| {
            *t = Some(Tray {
                state_file,
                state,
                fired: Fired::default(),
                started: Instant::now(),
                login,
                taskbar_created: RegisterWindowMessageW(wide("TaskbarCreated").as_ptr()),
            });
        });
        // A hidden top-level window (not message-only: those never hear TaskbarCreated).
        let hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, class.as_ptr(), title.as_ptr(), WS_POPUP, 0, 0, 0, 0, ptr::null_mut(), ptr::null_mut(), instance, ptr::null());
        if hwnd.is_null() {
            return;
        }
        // At sign-in the taskbar may not be there yet; TaskbarCreated adds the icon then.
        show_icon(hwnd, &tooltip, true);
        SetTimer(hwnd, 1, TIMER_MS, None);

        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}
