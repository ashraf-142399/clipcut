# ClipCut — authorized video trimmer

A local Flask web app that previews YouTube links using YouTube's embedded player and trims uploaded, authorized video files with FFmpeg.

## Important YouTube limitation
The pasted YouTube URL is used for **preview only**. This app does not extract or download YouTube streams. YouTube's terms and creator rights may restrict downloading. To trim a video, upload a file you own or are authorized to download/edit (for example, a creator-provided download or your own original file).

## Requirements
- Windows 10/11, macOS, or Linux
- Python 3.10+
- FFmpeg and FFprobe installed and available on PATH

Check installation:
```bash
ffmpeg -version
ffprobe -version
python --version
```

## Run on Windows
Open PowerShell in this folder:
```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install -r requirements.txt
py app.py
```
Open http://127.0.0.1:5000

If PowerShell blocks activation, run:
```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py
```

## Run on macOS/Linux
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```
Open http://127.0.0.1:5000

## How to use
1. Paste a YouTube URL and press Preview if you want the embedded preview. This does not download it.
2. Select a local video file that you own or are authorized to edit.
3. Click Upload video. ClipCut reads the duration using FFprobe.
4. Enter start/end as HH:MM:SS (or seconds), or use the timeline sliders.
5. Click Trim & Download MP4.
6. Wait for processing, then click Download trimmed MP4.

## Notes
- Output is MP4 (H.264 video + AAC audio), CRF 18, faststart enabled.
- The app re-encodes for broad compatibility and accurate cuts. The output may differ slightly from the source due to encoding.
- Upload limit is 2 GB by default; adjust `MAX_CONTENT_LENGTH` in `app.py` if needed.
- This is intended for local/private use. Do not expose the Flask development server directly to the public internet.
- Uploaded source and output files are stored in `uploads/` and `outputs/`. Delete them manually when no longer needed.
