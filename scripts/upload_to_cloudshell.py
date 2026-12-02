import sys
import os
import base64
import hashlib
import time
import subprocess
from cloudshell_exec import focus_cloudshell, send_keystroke_line, get_terminal_text

def upload_file(local_path, remote_path):
    with open(local_path, "rb") as f:
        data = f.read()
    
    sha256_local = hashlib.sha256(data).hexdigest()
    b64 = base64.b64encode(data).decode('ascii')
    print(f"Uploading {local_path} ({len(data)} bytes, b64: {len(b64)} chars, sha256: {sha256_local}) to {remote_path}...")

    focus_cloudshell()
    send_keystroke_line(f"rm -f /tmp/upload.b64 {remote_path}", delay=0.3)
    
    chunk_size = 2000
    total_chunks = (len(b64) + chunk_size - 1) // chunk_size
    print(f"Total chunks: {total_chunks}")
    
    for i in range(0, len(b64), chunk_size):
        chunk = b64[i:i+chunk_size]
        send_keystroke_line(f"echo -n '{chunk}' >> /tmp/upload.b64", delay=0.25)
        print(f"Sent chunk {(i // chunk_size) + 1}/{total_chunks}")
            
    send_keystroke_line(f"base64 -d /tmp/upload.b64 > {remote_path} && rm -f /tmp/upload.b64", delay=1.0)
    send_keystroke_line(f"sha256sum {remote_path}", delay=2.0)
    
    text = get_terminal_text()
    for line in text.splitlines()[-10:]:
        print("CS:", line)
    if sha256_local in text:
        print(f"SUCCESS: {remote_path} verified with exact SHA256 {sha256_local}!")
        return True
    else:
        print("WARNING: Checksum not found in recent output, checking...")
        return False

if __name__ == '__main__':
    local_p = sys.argv[1]
    remote_p = sys.argv[2]
    upload_file(local_p, remote_p)
