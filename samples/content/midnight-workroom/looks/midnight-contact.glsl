uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 resolution;
uniform float cameraNear;
uniform float cameraFar;
uniform float strength;
varying vec2 vUv;

float depthAt(vec2 uv) {
    float d = texture2D(tDepth, clamp(uv, 0.001, 0.999)).r;
    return (cameraNear * cameraFar) /
        max(cameraFar - d * (cameraFar - cameraNear), 0.00001);
}
vec3 viewPoint(vec2 uv, float aspect) {
    float depth = depthAt(uv);
    return vec3((uv * 2.0 - 1.0) * vec2(aspect, 1.0) * depth * 0.294, -depth);
}
float occluder(vec2 uv, vec3 p, vec3 n, float aspect) {
    vec3 ray = viewPoint(uv, aspect) - p;
    float lengthRay = length(ray);
    float height = dot(n, ray);
    float direction = max(0.0, height / max(lengthRay, 0.0001) - 0.105);
    return direction * smoothstep(0.0018, 0.013, height) *
        (1.0 - smoothstep(0.052, 0.142, lengthRay));
}
void main() {
    vec4 color = texture2D(tColor, vUv);
    vec2 size = max(resolution, vec2(1.0));
    vec2 pixel = 1.0 / size;
    float aspect = size.x / size.y;
    vec3 p = viewPoint(vUv, aspect);
    float depth = -p.z;
    if (depth >= cameraFar * 0.99 || depth < 1.15) {
        gl_FragColor = color;
        return;
    }
    vec3 left = viewPoint(vUv - vec2(pixel.x, 0.0), aspect);
    vec3 right = viewPoint(vUv + vec2(pixel.x, 0.0), aspect);
    vec3 down = viewPoint(vUv - vec2(0.0, pixel.y), aspect);
    vec3 up = viewPoint(vUv + vec2(0.0, pixel.y), aspect);
    vec3 x = abs(left.z - p.z) < abs(right.z - p.z) ? p - left : right - p;
    vec3 y = abs(down.z - p.z) < abs(up.z - p.z) ? p - down : up - p;
    vec3 normal = cross(x, y);
    float normalLength = length(normal);
    if (normalLength < 0.000001) {
        gl_FragColor = color;
        return;
    }
    vec3 n = normal / normalLength;
    float receiver = smoothstep(0.43, 0.78, n.y);
    float radius = clamp(0.112 * size.y / (0.588 * depth), 2.5, 34.0);
    float occlusion = 0.0;
    for (int i = 0; i < 8; i++) {
        float angle = float(i) * 0.785398163 + 0.19635;
        vec2 direction = vec2(cos(angle), sin(angle)) * pixel * radius;
        float nearAO = occluder(vUv + direction * 0.28, p, n, aspect);
        float midAO = occluder(vUv + direction * 0.61, p, n, aspect);
        float farAO = occluder(vUv + direction, p, n, aspect);
        occlusion += max(nearAO, max(midAO * 0.92, farAO * 0.74));
    }
    float shade = clamp(occlusion * 0.125 * receiver * smoothstep(1.15, 1.70, depth) * strength, 0.0, 0.34);
    gl_FragColor = vec4(color.rgb * (1.0 - shade), color.a);
}