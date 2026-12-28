import os
import re
import uuid
import subprocess
import threading
import time
from pathlib import Path
import ipaddress
import socket
import requests
from urllib.parse import urlparse
from flask import Flask, render_template, request, jsonify, send_file, abort
from werkzeug.utils import secure_filename

BASE = Path(__file__).resolve().parent
UPLOAD_DIR = BASE / "uploads"
OUTPUT_DIR = BASE / "outputs"
UPLOAD_DIR.mkdir(exist_ok=True)
OUTPUT_DIR.mkdir(exist_ok=True)
ALLOWED = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024 * 1024
jobs = {}

MAX_URL_VIDEO_SIZE = 500 * 1024 * 1024  # 500 MB

def ffmpeg_path():
    return "ffmpeg"

def parse_time(value):
    value = (value or "").strip()
    if re.fullmatch(r"\d+(\.\d+)?", value):
        return float(value)
    parts = value.split(":")
    if len(parts) != 3 or not all(re.fullmatch(r"\d+(\.\d+)?", p) for p in parts):
        raise ValueError("Use HH:MM:SS (or seconds).")
    h, m, s = map(float, parts)
    if m >= 60 or s >= 60:
        raise ValueError("Minutes and seconds must be below 60.")
    return h * 3600 + m * 60 + s

def probe_duration(path):
    cmd = ["ffprobe", "-v", "error", "-show_entries", "format=duration",
           "-of", "default=noprint_wrappers=1:nokey=1", str(path)]
    out = subprocess.check_output(cmd, text=True, stderr=subprocess.STDOUT).strip()
    return float(out)

def run_trim(job_id, source, start, end, output):
    try:
        duration = end - start
        cmd = [ffmpeg_path(), "-y", "-ss", str(start), "-i", str(source),
               "-t", str(duration), "-map", "0:v:0?", "-map", "0:a:0?",
               "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
               "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
               "-progress", "pipe:1", "-nostats", str(output)]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, bufsize=1)
        jobs[job_id]["status"] = "processing"
        for line in proc.stdout:
            if line.startswith("out_time_ms="):
                try:
                    seconds = int(line.split("=", 1)[1]) / 1_000_000
                    jobs[job_id]["progress"] = min(99, int(seconds / duration * 100))
                except Exception:
                    pass
        stderr = proc.stderr.read()
        code = proc.wait()
        if code != 0:
            raise RuntimeError(stderr[-1200:] or "FFmpeg processing failed.")
        jobs[job_id].update(status="done", progress=100, filename=output.name)
    except Exception as exc:
        jobs[job_id].update(status="error", error=str(exc))

@app.get("/")
def index():
    return render_template("index.html")

@app.post("/api/upload")
def upload():
    f = request.files.get("video")
    if not f or not f.filename:
        return jsonify(error="Choose a video file first."), 400
    ext = Path(secure_filename(f.filename)).suffix.lower()
    if ext not in ALLOWED:
        return jsonify(error="Unsupported format. Upload MP4, MOV, MKV, WEBM, AVI, or M4V."), 400
    name = f"{uuid.uuid4().hex}{ext}"
    path = UPLOAD_DIR / name
    f.save(path)
    try:
        duration = probe_duration(path)
    except Exception as exc:
        path.unlink(missing_ok=True)
        return jsonify(error=f"Could not read this video. Check FFmpeg/FFprobe. {exc}"), 400
    return jsonify(file_id=name, duration=duration, filename=secure_filename(f.filename))

@app.post("/api/import-url")
def import_url():
    data = request.get_json(silent=True) or {}
    url = (data.get("url") or "").strip()

    try:
        parsed = urlparse(url)

        if parsed.scheme != "https" or not parsed.hostname:
            return jsonify(error="Use a valid HTTPS direct video URL."), 400

        if parsed.username or parsed.password:
            return jsonify(error="Unsupported URL."), 400

        addresses = socket.getaddrinfo(
            parsed.hostname, 443, type=socket.SOCK_STREAM
        )

        for address in addresses:
            if not ipaddress.ip_address(address[4][0]).is_global:
                return jsonify(error="Host not allowed."), 400

        with requests.get(
            url, stream=True, timeout=(10, 60),
            allow_redirects=False
        ) as response:

            if response.status_code != 200:
                return jsonify(error="Could not access video URL."), 400

            content_type = response.headers.get("Content-Type", "").lower()
            if not content_type.startswith("video/"):
                return jsonify(error="URL must point directly to a video file."), 400

            length = response.headers.get("Content-Length")
            if length and int(length) > MAX_URL_VIDEO_SIZE:
                return jsonify(error="Video exceeds 500 MB."), 413

            name = f"{uuid.uuid4().hex}.mp4"
            path = UPLOAD_DIR / name
            total = 0

            try:
                with open(path, "wb") as output:
                    for chunk in response.iter_content(1024 * 1024):
                        if not chunk:
                            continue
                        total += len(chunk)
                        if total > MAX_URL_VIDEO_SIZE:
                            raise ValueError("Video exceeds 500 MB.")
                        output.write(chunk)

                duration = probe_duration(path)

            except Exception:
                path.unlink(missing_ok=True)
                raise

        return jsonify(
            file_id=name,
            duration=duration,
            filename="Imported video"
        )

    except Exception as exc:
        return jsonify(error=f"Import failed: {exc}"), 400
        
@app.post("/api/trim")
def trim():
    data = request.get_json(silent=True) or {}
    file_id = data.get("file_id", "")
    if not re.fullmatch(r"[a-f0-9]{32}\.(mp4|mov|mkv|webm|avi|m4v)", file_id):
        return jsonify(error="Upload a valid video first."), 400
    source = UPLOAD_DIR / file_id
    if not source.exists():
        return jsonify(error="Uploaded video not found. Please upload it again."), 404
    try:
        start = parse_time(data.get("start"))
        end = parse_time(data.get("end"))
        duration = probe_duration(source)
        if start < 0 or end <= start or end > duration:
            return jsonify(error=f"Enter valid times: 0 ≤ start < end ≤ {duration:.2f} seconds."), 400
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    except Exception:
        return jsonify(error="Could not validate the video duration."), 400
    job_id = uuid.uuid4().hex
    output = OUTPUT_DIR / f"clipcut_{job_id[:8]}.mp4"
    jobs[job_id] = {"status": "queued", "progress": 0}
    threading.Thread(target=run_trim, args=(job_id, source, start, end, output), daemon=True).start()
    return jsonify(job_id=job_id)

@app.get("/api/status/<job_id>")
def status(job_id):
    job = jobs.get(job_id)
    if not job:
        return jsonify(error="Job not found."), 404
    result = dict(job)
    if result.get("status") == "done":
        result["download_url"] = f"/api/download/{job_id}"
    return jsonify(result)

@app.get("/api/download/<job_id>")
def download(job_id):
    job = jobs.get(job_id)
    if not job or job.get("status") != "done":
        abort(404)
    path = OUTPUT_DIR / job["filename"]
    if not path.exists():
        abort(404)
    return send_file(path, as_attachment=True, download_name=job["filename"], mimetype="video/mp4")

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
import ipaddress
import socket
from urllib.parse import urlparse
import requests
