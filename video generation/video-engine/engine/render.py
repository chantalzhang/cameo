"""Assemble a timeline into an H.264/AAC MP4. Footage frames come from sources."""

from __future__ import annotations

from pathlib import Path

from engine.beats import group_blocks
from engine.media import probe, run_command
from engine.styles import TITLE_DURATION

FONT_CANDIDATES = (
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
)


def find_font() -> Path:
    for path in FONT_CANDIDATES:
        if path.is_file():
            return path
    raise FileNotFoundError("No sans-serif font found for the title card")


def _fit(stream: str, tag: str, width: int, height: int) -> str:
    """Scale to fit. The padded field is a blurred cover of the same frame."""
    return (
        f"[{stream}]split=2[{tag}b][{tag}f];"
        f"[{tag}b]scale={max(16, width // 4)}:{max(16, height // 4)}:"
        f"force_original_aspect_ratio=increase,crop={max(16, width // 4)}:{max(16, height // 4)},"
        f"boxblur=8:1,scale={width}:{height}:flags=bilinear[{tag}bg];"
        f"[{tag}f]scale={width}:{height}:force_original_aspect_ratio=decrease[{tag}fg];"
        f"[{tag}bg][{tag}fg]overlay=(W-w)/2:(H-h)/2,setsar=1[{tag}]"
    )


def render_segment(
    sources: list[tuple[Path, float, float]],
    dest: Path,
    *,
    width: int,
    height: int,
) -> None:
    """Render one full-frame clip, or a side-by-side pair when two sources are given."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if len(sources) == 1:
        src, start, duration = sources[0]
        filt = _fit("0:v", "v", width, height) + f";[v]fps=30,format=yuv420p[out]"
        args = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(src),
            "-filter_complex", filt, "-map", "[out]", "-an",
            "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p", str(dest),
        ]
    elif len(sources) == 2:
        half = width // 2
        rest = width - half
        left = _fit("0:v", "l", half, height)
        right = _fit("1:v", "r", rest, height)
        filt = left + ";" + right + ";[l][r]hstack=inputs=2,fps=30,format=yuv420p[out]"
        a_src, a_start, a_dur = sources[0]
        b_src, b_start, b_dur = sources[1]
        duration = min(a_dur, b_dur)
        args = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-ss", f"{a_start:.3f}", "-t", f"{duration:.3f}", "-i", str(a_src),
            "-ss", f"{b_start:.3f}", "-t", f"{duration:.3f}", "-i", str(b_src),
            "-filter_complex", filt, "-map", "[out]", "-an",
            "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p", str(dest),
        ]
    else:
        raise ValueError("A segment has one clip or one split-screen pair")
    run_command(args, timeout=180)


def render_title(
    dest: Path,
    *,
    width: int,
    height: int,
    handle_a: str,
    handle_b: str,
    work_dir: Path,
    subtle: bool = False,
) -> None:
    font = find_font()
    work_dir.mkdir(parents=True, exist_ok=True)
    ink = "0xC8C8C8" if subtle else "0xF5F5F5"
    scale = 0.85 if subtle else 1.0
    lines = [
        ("cameo.", int(height * 0.045 * scale), ink, 0.34),
        (f"{handle_a}  ×  {handle_b}", int(height * 0.028 * scale), ink, 0.44),
        ("TWO PERSPECTIVES.", int(height * 0.026 * scale), ink, 0.54),
        ("ONE CUT.", int(height * 0.026 * scale), ink, 0.60),
        ("Edited montage of existing work. Not a joint production.", int(height * 0.016 * scale), "0x888888", 0.74),
    ]
    filters = []
    for index, (text, size, color, y_frac) in enumerate(lines):
        text_path = work_dir / f"title_{index}.txt"
        text_path.write_text(text + "\n", encoding="utf-8")
        filters.append(
            "drawtext="
            f"fontfile={font}:"
            f"textfile={text_path}:"
            f"fontsize={size}:"
            f"fontcolor={color}:"
            f"x=(w-text_w)/2:y=h*{y_frac:.3f}"
        )
    vf = ",".join(filters)
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-f", "lavfi", "-i", f"color=c=0x080808:s={width}x{height}:d={TITLE_DURATION:.3f}:r=30",
            "-vf", vf, "-an",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p", "-r", "30", str(dest),
        ],
        timeout=60,
    )


def extract_source_audio(src: Path, start: float, duration: float, dest: Path) -> None:
    """PCM wav of the source window. Silence if the file has no audio."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    probe_info = probe(src)
    if probe_info.get("audioCodec") is None:
        run_command(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
                "-f", "lavfi", "-i", f"anullsrc=r=44100:cl=mono:d={duration:.3f}",
                "-t", f"{duration:.3f}", "-c:a", "pcm_s16le", str(dest),
            ],
            timeout=30,
        )
        return
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(src),
            "-vn", "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", str(dest),
        ],
        timeout=60,
    )


def concat_source_audio(wavs: list[Path], dest: Path) -> None:
    listing = dest.with_suffix(".txt")
    listing.write_text("".join(f"file '{wav.resolve()}'\n" for wav in wavs), encoding="utf-8")
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-f", "concat", "-safe", "0", "-i", str(listing),
            "-c:a", "pcm_s16le", str(dest),
        ],
        timeout=60,
    )


def mux_program_audio(video: Path, audio_wav: Path, dest: Path) -> None:
    """Attach the picture-synced program (source dialogue), lightly normalized."""
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-i", str(video),
            "-i", str(audio_wav),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
            "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=none",
            "-shortest", "-movflags", "+faststart",
            str(dest),
        ],
        timeout=180,
    )


def mux_soundtrack(
    video: Path,
    soundtrack: Path,
    dest: Path,
    duration: float,
    *,
    bed_gain: float = 0.92,
) -> None:
    fade_start = max(0.0, duration - 1.2)
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-i", str(video),
            "-stream_loop", "-1", "-i", str(soundtrack),
            "-map", "0:v:0", "-map", "1:a:0",
            "-t", f"{duration:.3f}",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
            "-af",
            (
                f"afade=t=in:st=0:d=0.35,afade=t=out:st={fade_start:.3f}:d=1.0,"
                f"volume={bed_gain:.2f},loudnorm=I=-14:TP=-1.5:LRA=11:print_format=none"
            ),
            "-movflags", "+faststart",
            str(dest),
        ],
        timeout=180,
    )


def render_timeline(
    clips: list[dict],
    soundtrack: Path,
    dest: Path,
    *,
    width: int,
    height: int,
    handle_a: str,
    handle_b: str,
    work_dir: Path,
    subtle_title: bool = False,
) -> float:
    """Return the finished duration. Audio is the source audio of each cut, in order."""
    blocks = group_blocks(clips)
    if not blocks:
        raise ValueError("Timeline has no clips")
    work_dir.mkdir(parents=True, exist_ok=True)
    parts: list[Path] = []
    wavs: list[Path] = []
    for index, block in enumerate(blocks):
        part = work_dir / f"seg_{index:02d}.mp4"
        sources = [
            (Path(clip["sourcePath"]), float(clip["sourceStart"]), float(clip["duration"]))
            for clip in block["clips"]
        ]
        render_segment(sources, part, width=width, height=height)
        parts.append(part)
        wav = work_dir / f"seg_{index:02d}.wav"
        if len(sources) == 1:
            src, start, duration = sources[0]
            extract_source_audio(src, start, duration, wav)
        else:
            left = work_dir / f"seg_{index:02d}_a.wav"
            right = work_dir / f"seg_{index:02d}_b.wav"
            a_src, a_start, a_dur = sources[0]
            b_src, b_start, b_dur = sources[1]
            duration = min(a_dur, b_dur)
            extract_source_audio(a_src, a_start, duration, left)
            extract_source_audio(b_src, b_start, duration, right)
            run_command(
                [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
                    "-i", str(left), "-i", str(right),
                    "-filter_complex", "amix=inputs=2:duration=shortest:normalize=0",
                    "-c:a", "pcm_s16le", str(wav),
                ],
                timeout=60,
            )
        wavs.append(wav)
    title = work_dir / "title.mp4"
    render_title(
        title,
        width=width,
        height=height,
        handle_a=handle_a,
        handle_b=handle_b,
        work_dir=work_dir,
        subtle=subtle_title,
    )
    parts.append(title)
    title_wav = work_dir / "title.wav"
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-f", "lavfi", "-i", f"anullsrc=r=44100:cl=mono:d={TITLE_DURATION:.3f}",
            "-t", f"{TITLE_DURATION:.3f}", "-c:a", "pcm_s16le", str(title_wav),
        ],
        timeout=30,
    )
    wavs.append(title_wav)
    concat_list = work_dir / "concat.txt"
    concat_list.write_text("".join(f"file '{part.resolve()}'\n" for part in parts), encoding="utf-8")
    silent = work_dir / "silent.mp4"
    run_command(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin",
            "-f", "concat", "-safe", "0", "-i", str(concat_list),
            "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p", "-r", "30", str(silent),
        ],
        timeout=120,
    )
    program = work_dir / "program.wav"
    concat_source_audio(wavs, program)
    mux_program_audio(silent, program, dest)
    final = probe(dest)
    return float(final["duration"])
