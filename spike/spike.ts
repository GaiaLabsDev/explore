// M0: is plain Canvas 2D enough for the bytes of a ROM, or does it take WebGL? And does @gaialabs/core run in a worker?
const SIZE = 0x400000, BANKS = 64, COLS = 8, GAP = 24, STEP = 256 + GAP, FRAMES = 240;
const KIND = [[29, 53, 80], [10, 159, 238], [255, 198, 26], [23, 167, 123], [242, 102, 63], [134, 169, 200]];
const rom = new Uint8Array(SIZE), kinds = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i += 65536) crypto.getRandomValues(rom.subarray(i, i + 65536));
for (let i = 0, k = 0; i < SIZE;) { const n = 200 + (rom[i] << 5); kinds.fill(k++ % 6, i, i + n); i += n; }

interface Camera { x: number; y: number; scale: number }
type Renderer = (camera: Camera, width: number, height: number) => void;

function canvas2d(canvas: HTMLCanvasElement): Renderer {
    const g = canvas.getContext('2d', { alpha: false })!;
    const tiles = Array.from({ length: BANKS }, (_, bank) => {
        const tile = document.createElement('canvas'); tile.width = tile.height = 256;
        const image = new ImageData(256, 256), out = new Uint32Array(image.data.buffer);
        for (let i = 0, at = bank << 16; i < 65536; i++, at++) {
            const [r, gr, b] = KIND[kinds[at]], light = 160 + (rom[at] * 95 >> 8);
            out[i] = 0xFF000000 | (b * light >> 8) << 16 | (gr * light >> 8) << 8 | r * light >> 8;
        }
        tile.getContext('2d')!.putImageData(image, 0, 0);
        return tile;
    });
    return ({ x, y, scale }, w, h) => {
        g.fillStyle = '#07294a'; g.fillRect(0, 0, w, h);
        g.imageSmoothingEnabled = scale < 1;
        for (let bank = 0; bank < BANKS; bank++) {
            const px = (bank % COLS * STEP - x) * scale, py = ((bank / COLS | 0) * STEP - y) * scale, s = 256 * scale;
            if (px < w && py < h && px + s > 0 && py + s > 0) g.drawImage(tiles[bank], px, py, s, s);
        }
    };
}

function webgl(canvas: HTMLCanvasElement): Renderer {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('no WebGL 2');
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0,1);}`], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;precision highp int;precision highp usampler2D;
uniform usampler2D rom,kinds;uniform vec3 cam;uniform float height;uniform vec3 colors[6];out vec4 o;
void main(){vec2 w=vec2(gl_FragCoord.x,height-gl_FragCoord.y)/cam.z+cam.xy;ivec2 t=ivec2(floor(w/${STEP}.)),i=ivec2(floor(w))-t*${STEP};
if(t.x<0||t.y<0||t.x>=${COLS}||t.y>=${BANKS / COLS}||i.x>255||i.y>255){o=vec4(.027,.161,.29,1);return;}
int at=((t.y*${COLS}+t.x)<<16)|(i.y<<8)|i.x;ivec2 q=ivec2(at&2047,at>>11);
o=vec4(colors[int(texelFetch(kinds,q,0).r)]*(.625+float(texelFetch(rom,q,0).r)/690.),1);}`]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)!);
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program); gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    [rom, kinds].forEach((data, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, 2048, 2048, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, data);
        gl.uniform1i(gl.getUniformLocation(program, unit ? 'kinds' : 'rom'), unit);
    });
    gl.uniform3fv(gl.getUniformLocation(program, 'colors'), KIND.flat().map(v => v / 255));
    const cam = gl.getUniformLocation(program, 'cam'), height = gl.getUniformLocation(program, 'height');
    return ({ x, y, scale }, w, h) => { gl.viewport(0, 0, w, h); gl.uniform3f(cam, x, y, scale); gl.uniform1f(height, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
}

const frame = () => new Promise<number>(requestAnimationFrame);
const percentile = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * p)];

async function measure(name: string, create: (canvas: HTMLCanvasElement) => Renderer) {
    const canvas = document.createElement('canvas'), ratio = devicePixelRatio;
    document.getElementById('stage')!.replaceChildren(canvas);
    const w = canvas.width = Math.round(canvas.clientWidth * ratio), h = canvas.height = Math.round(canvas.clientHeight * ratio);
    const t = performance.now(), draw = create(canvas);
    draw({ x: 0, y: 0, scale: w / (COLS * STEP) }, w, h);
    const setup = performance.now() - t, script: number[] = [], gaps: number[] = [];
    let last = await frame(); last = await frame();
    for (let i = 0; i < FRAMES; i++) {
        // From the whole cartridge down to single bytes and back, while it pans
        const p = i / FRAMES, fit = w / (COLS * STEP), scale = fit * (40 / fit) ** (.5 - .5 * Math.cos(p * Math.PI * 2));
        const start = performance.now();
        draw({ x: 900 + 500 * Math.sin(p * 9) - w / 2 / scale, y: 900 + 500 * Math.cos(p * 7) - h / 2 / scale, scale }, w, h);
        script.push(performance.now() - start);
        const now = await frame(); gaps.push(now - last); last = now;
    }
    const mean = gaps.reduce((a, b) => a + b) / gaps.length;
    return { name, setupMs: +setup.toFixed(1), fps: +(1000 / mean).toFixed(1), frameP95Ms: +percentile(gaps, .95).toFixed(1), worstFrameMs: +Math.max(...gaps).toFixed(1), scriptP95Ms: +percentile(script, .95).toFixed(2), canvas: `${w}x${h}` };
}

const core = () => new Promise<unknown>(done => {
    const worker = new Worker(new URL('./core-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => { done(e.data); worker.terminate(); };
    worker.onerror = e => done({ error: e.message });
});

async function run() {
    const out = document.getElementById('out')!, result: Record<string, unknown> = { agent: navigator.userAgent, ratio: devicePixelRatio };
    for (const [name, create] of [['canvas2d', canvas2d], ['webgl', webgl]] as const) {
        out.textContent = `Measuring ${name}`;
        try { result[name] = await measure(name, create); } catch (e) { result[name] = String(e); }
    }
    result.core = await core();
    out.textContent = JSON.stringify(result, null, 2);
    (globalThis as any).spikeResult = result;
}
document.getElementById('run')!.addEventListener('click', run);
run();
