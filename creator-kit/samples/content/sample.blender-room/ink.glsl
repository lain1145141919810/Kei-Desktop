// A look made by a creator: ink lines on paper. The generic renderer gives every post shader the same inputs:
//   tColor (the picture), tDepth (its depth, 0..1), resolution (pixels), time (seconds), cameraNear, cameraFar, vUv,
//   plus the look's own uniforms from kei-content.json (here: paper, amount).
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 resolution;
uniform float time;
uniform float cameraNear;
uniform float cameraFar;
uniform vec3 paper;
uniform float amount;
varying vec2 vUv;

// Distance from the camera in metres.
float metres(vec2 o) {
    float d = texture2D(tDepth, vUv + o / resolution).r * 2.0 - 1.0;
    return 2.0 * cameraNear * cameraFar / (cameraFar + cameraNear - d * (cameraFar - cameraNear));
}
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
    vec3 c = texture2D(tColor, vUv).rgb;
    float here = metres(vec2(0.0));
    float edge = (abs(metres(vec2(1.0, 0.0)) - metres(vec2(-1.0, 0.0))) + abs(metres(vec2(0.0, 1.0)) - metres(vec2(0.0, -1.0)))) / here;
    float line = smoothstep(0.03, 0.10, edge);
    // Three tones of ink wash, then the lines.
    float l = lum(c);
    float wash = l > 0.55 ? 1.0 : l > 0.28 ? 0.80 : 0.58;
    vec3 ink = mix(paper * wash, vec3(0.12, 0.10, 0.09), line);
    gl_FragColor = vec4(mix(c, ink, amount), 1.0);
}
