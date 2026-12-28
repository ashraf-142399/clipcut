
const $ = id => document.getElementById(id);

let uploaded = null;
let duration = 0;
let youtubePlayer = null;
let youtubeReady = false;

// Time conversion
function seconds(value) {
    value = value.trim();

    if (/^\d+(\.\d+)?$/.test(value)) {
        return Number(value);
    }

    const parts = value.split(":");

    if (
        parts.length !== 3 ||
        parts.some(x => x.trim() === "" || !Number.isFinite(Number(x)))
    ) {
        throw Error("Use HH:MM:SS or seconds.");
    }

    const [h, m, s] = parts.map(Number);

    if (m >= 60 || s >= 60) {
        throw Error("Minutes and seconds must be below 60.");
    }

    return h * 3600 + m * 60 + s;
}

function stamp(n) {
    n = Math.max(0, n);

    const h = Math.floor(n / 3600);
    const m = Math.floor(n % 3600 / 60);
    const s = Math.floor(n % 60);

    return [h, m, s]
        .map(x => String(x).padStart(2, "0"))
        .join(":");
}

// Recognize YouTube links
function youtubeId(url) {
    try {
        const u = new URL(url);
        const host = u.hostname.replace(/^www\./, "");

        if (host === "youtu.be") {
            return u.pathname.slice(1).split("/")[0];
        }

        if (["youtube.com", "m.youtube.com"].includes(host)) {
            if (u.pathname === "/watch") {
                return u.searchParams.get("v");
            }

            const match = u.pathname.match(
                /^\/(embed|shorts)\/([^/?]+)/
            );

            return match ? match[2] : null;
        }
    } catch {}

    return null;
}

// Load official YouTube player API
function loadYouTubeAPI() {
    if (window.YT && window.YT.Player) return;

    if (document.getElementById("youtube-api")) return;

    const script = document.createElement("script");
    script.id = "youtube-api";
    script.src = "https://www.youtube.com/iframe_api";

    document.head.appendChild(script);
}

// Create timestamp controls
const controls = document.createElement("div");
controls.className = "times";
controls.innerHTML = `
    <button type="button" id="setStart" class="secondary">
        Set Start from Preview
    </button>
    <button type="button" id="setEnd" class="secondary">
        Set End from Preview
    </button>
`;

$("ytPreview").insertAdjacentElement("afterend", controls);

const previewStatus = document.createElement("p");
previewStatus.className = "muted small";
previewStatus.textContent = "Preview a YouTube video to capture timestamps.";
controls.insertAdjacentElement("afterend", previewStatus);

// Set start and end from current YouTube playback position
function captureTime(field) {
    if (!youtubeReady || !youtubePlayer) {
        $("error").textContent = "Preview a YouTube video first.";
        return;
    }

    const current = youtubePlayer.getCurrentTime();

    if (!Number.isFinite(current)) {
        $("error").textContent = "Could not read playback time.";
        return;
    }

    $(field).value = stamp(current);

    if (field === "start") {
        $("startRange").value = current;
    } else {
        $("endRange").value = current;
    }

    $("error").textContent = "";
    previewStatus.textContent =
        `${field === "start" ? "Start" : "End"} time set to ${stamp(current)}.`;
}

$("setStart").onclick = () => captureTime("start");
$("setEnd").onclick = () => captureTime("end");

// Load YouTube player when API is ready
window.onYouTubeIframeAPIReady = function () {
    youtubeReady = true;
};

function createYouTubePlayer(videoId) {
    youtubeReady = false;
    youtubePlayer = null;

    $("ytPreview").innerHTML = `
        <div id="clipcutYoutubePlayer"></div>
    `;

    const waitForAPI = setInterval(() => {
        if (window.YT && window.YT.Player) {
            clearInterval(waitForAPI);

            youtubePlayer = new YT.Player("clipcutYoutubePlayer", {
                width: "100%",
                height: "390",
                videoId: videoId,
                playerVars: {
                    origin: window.location.origin,
                    playsinline: 1
                },
                events: {
                    onReady: event => {
                        youtubeReady = true;

                        const videoDuration =
                            event.target.getDuration();

                        if (videoDuration > 0) {
                            $("startRange").max = videoDuration;
                            $("endRange").max = videoDuration;
                            $("endRange").value =
                                Math.min(10, videoDuration);
                        }

                        previewStatus.textContent =
                            "Preview ready. Play the video and set your timestamps.";
                    },
                    onError: () => {
                        previewStatus.textContent =
                            "This video cannot be played in the embedded preview.";
                    }
                }
            });
        }
    }, 200);
}

// Preview button
$("previewBtn").onclick = () => {
    const id = youtubeId($("yturl").value);

    if (!id) {
        $("error").textContent = "Enter a valid YouTube URL.";
        return;
    }

    $("error").textContent = "";
    $("ytPreview").classList.remove("hidden");
    previewStatus.textContent = "Loading YouTube preview...";

    createYouTubePlayer(id);
    loadYouTubeAPI();
};

// Local video upload
function setVideo(fileId, videoDuration, filename) {
    uploaded = fileId;
    duration = videoDuration;

    $("videoInfo").classList.remove("hidden");
    $("videoInfo").textContent =
        `Loaded: ${filename} · Duration: ${stamp(duration)}`;

    $("trimBtn").disabled = false;

    $("startRange").max = duration;
    $("endRange").max = duration;

    $("startRange").value = 0;
    $("endRange").value = Math.min(10, duration);

    $("start").value = "00:00:00";
    $("end").value = stamp(Math.min(10, duration));
}

$("file").onchange = () => {
    $("fileLabel").textContent =
        $("file").files[0]?.name ||
        "Upload an authorized video file for trimming";
};

$("uploadBtn").onclick = async () => {
    const file = $("file").files[0];

    if (!file) {
        $("error").textContent = "Choose a video file first.";
        return;
    }

    $("error").textContent = "";
    $("uploadBtn").disabled = true;
    $("uploadBtn").textContent = "Uploading…";

    try {
        const formData = new FormData();
        formData.append("video", file);

        const response = await fetch("/api/upload", {
            method: "POST",
            body: formData
        });

        const data = await response.json();

        if (!response.ok) {
            throw Error(data.error || "Upload failed.");
        }

        setVideo(data.file_id, data.duration, data.filename);

    } catch (error) {
        $("error").textContent = error.message;
    } finally {
        $("uploadBtn").disabled = false;
        $("uploadBtn").textContent = "Upload video";
    }
};

// Timeline controls
$("startRange").oninput = () => {
    $("start").value = stamp(Number($("startRange").value));
};

$("endRange").oninput = () => {
    $("end").value = stamp(Number($("endRange").value));
};

$("start").onchange = () => {
    try {
        $("startRange").value = seconds($("start").value);
    } catch {}
};

$("end").onchange = () => {
    try {
        $("endRange").value = seconds($("end").value);
    } catch {}
};

// Trim and download an authorized uploaded video
$("trimBtn").onclick = async () => {
    try {
        if (!uploaded) {
            throw Error("Upload an authorized video file first.");
        }

        const start = seconds($("start").value);
        const end = seconds($("end").value);

        if (start < 0 || end <= start || end > duration) {
            throw Error("Choose valid start and end times.");
        }

        $("error").textContent = "";
        $("result").innerHTML = "";
        $("progressWrap").classList.remove("hidden");
        $("progress").style.width = "0%";
        $("status").textContent = "Starting FFmpeg…";
        $("trimBtn").disabled = true;

        const response = await fetch("/api/trim", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                file_id: uploaded,
                start: $("start").value,
                end: $("end").value
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw Error(data.error || "Could not start trimming.");
        }

        let done = false;

        while (!done) {
            await new Promise(resolve => setTimeout(resolve, 700));

            const result = await fetch("/api/status/" + data.job_id);
            const status = await result.json();

            if (!result.ok) {
                throw Error(status.error || "Could not read job status.");
            }

            $("progress").style.width =
                (status.progress || 0) + "%";

            $("status").textContent =
                status.status === "processing"
                    ? `Processing… ${status.progress || 0}%`
                    : status.status === "queued"
                    ? "Waiting for FFmpeg…"
                    : status.status === "done"
                    ? "Finished!"
                    : "Processing";

            if (status.status === "error") {
                throw Error(status.error);
            }

            if (status.status === "done") {
                done = true;

                const link = document.createElement("a");
                link.href = status.download_url;
                link.textContent = "⬇ Download trimmed MP4";

                $("result").appendChild(link);
            }
        }

    } catch (error) {
        $("error").textContent = error.message;
    } finally {
        $("trimBtn").disabled = !uploaded;
    }
};
