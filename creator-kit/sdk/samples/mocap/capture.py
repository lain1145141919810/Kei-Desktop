"""Step 1 of the camera workflow (docs/sdk/WORKFLOW.md): an ordinary video of a person → 3D body landmarks per frame.

    python capture.py <video> <out.json> [--start s] [--end s]

Uses MediaPipe Pose (BlazePose GHUM, model_complexity 2), the same detector BlendArMocap uses. The result is the
"world" landmarks: metres, centred on the hips. A short centred moving average takes the jitter out.
"""
import argparse
import json

import cv2
import mediapipe as mp

NAMES = ["nose", "left_eye_inner", "left_eye", "left_eye_outer", "right_eye_inner", "right_eye", "right_eye_outer", "left_ear", "right_ear",
         "mouth_left", "mouth_right", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow", "left_wrist", "right_wrist",
         "left_pinky", "right_pinky", "left_index", "right_index", "left_thumb", "right_thumb", "left_hip", "right_hip", "left_knee",
         "right_knee", "left_ankle", "right_ankle", "left_heel", "right_heel", "left_foot_index", "right_foot_index"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("out")
    ap.add_argument("--start", type=float, default=0)
    ap.add_argument("--end", type=float, default=1e9)
    ap.add_argument("--smooth", type=int, default=2, help="frames on each side of the moving average")
    a = ap.parse_args()
    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    frames, missing, n = [], 0, 0
    with mp.solutions.pose.Pose(static_image_mode=False, model_complexity=2, smooth_landmarks=True, min_detection_confidence=0.5) as pose:
        while True:
            ok, image = cap.read()
            if not ok:
                break
            t = n / fps
            n += 1
            if t < a.start:
                continue
            if t > a.end:
                break
            result = pose.process(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
            if not result.pose_world_landmarks:
                missing += 1
                frames.append(frames[-1] if frames else None)
                continue
            frames.append([[p.x, p.y, p.z, p.visibility] for p in result.pose_world_landmarks.landmark])
    frames = [f for f in frames if f is not None]
    k = a.smooth
    smooth = []
    for i in range(len(frames)):
        window = frames[max(0, i - k): i + k + 1]
        smooth.append([[sum(f[j][c] for f in window) / len(window) for c in range(3)] + [frames[i][j][3]] for j in range(33)])
    json.dump({"fps": fps, "names": NAMES, "frames": smooth, "missing": missing, "source": a.video.split("/")[-1]}, open(a.out, "w"))
    print(f"{len(smooth)} frames at {fps:.2f} fps, {missing} without a person")


if __name__ == "__main__":
    main()
