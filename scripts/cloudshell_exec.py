import base64
import ctypes
import subprocess
import time

cg = ctypes.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')

class CGPoint(ctypes.Structure):
    _fields_ = [('x', ctypes.c_double), ('y', ctypes.c_double)]

cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, CGPoint, ctypes.c_uint32]
cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
cg.CGEventPost.restype = None

def click_at(x, y):
    pt = CGPoint(x, y)
    down = cg.CGEventCreateMouseEvent(None, 1, pt, 0)
    up = cg.CGEventCreateMouseEvent(None, 2, pt, 0)
    cg.CGEventPost(0, down)
    time.sleep(0.05)
    cg.CGEventPost(0, up)
    time.sleep(0.1)

def focus_cloudshell():
    ascript = '''
    tell application "Safari"
        activate
        tell window 1
            repeat with t in tabs
                if ((URL of t) contains "575936991768") and (((name of t) contains "CloudShell") or ((URL of t) contains "cloudshell")) then
                    set current tab to t
                    exit repeat
                end if
            end repeat
        end tell
    end tell
    '''
    subprocess.run(['osascript', '-e', ascript], capture_output=True)
    time.sleep(0.2)
    click_at(735, 500)
    time.sleep(0.1)

def send_via_paste(text, delay=2):
    focus_cloudshell()
    p = subprocess.Popen(['pbcopy'], stdin=subprocess.PIPE)
    p.communicate(text.encode('utf-8'))
    ascript = '''
    tell application "System Events"
        tell process "Safari"
            keystroke "v" using command down
            delay 0.1
            keystroke return
        end tell
    end tell
    '''
    subprocess.run(['osascript', '-e', ascript], capture_output=True)
    time.sleep(delay)

def get_terminal_text():
    ascript = '''
    tell application "Safari"
        tell window 1
            repeat with t in tabs
                if ((URL of t) contains "575936991768") and (((name of t) contains "CloudShell") or ((URL of t) contains "cloudshell")) then
                    return text of t
                end if
            end repeat
        end tell
    end tell
    return ""
    '''
    res = subprocess.run(['osascript', '-e', ascript], capture_output=True, text=True)
    return res.stdout.replace('\xa0', ' ')

def exec_in_cloudshell(cmd_str, wait_sec=4):
    focus_cloudshell()
    cmd_str = f"export AWS_PAGER='' ; {cmd_str}"
    b64 = base64.b64encode(cmd_str.encode('utf-8')).decode('ascii')
    run_cmd = f"echo '{b64}' | base64 -d | bash"
    send_via_paste(run_cmd, delay=wait_sec)
    return get_terminal_text()

if __name__ == '__main__':
    import sys
    cmd = sys.argv[1] if len(sys.argv) > 1 else "whoami"
    out = exec_in_cloudshell(cmd)
    lines = [l.strip() for l in out.splitlines() if l.strip()]
    for l in lines[-15:]:
        print(l)
