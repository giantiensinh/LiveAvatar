// Camera frames stay in this worker. Only face pose and timing return to the app.
const base = new URL('.', self.location.href).href.replace(/\/$/, '');
self.exports = {};
self.importScripts(`${base}/vision_bundle.js`);
const { FaceLandmarker, FilesetResolver } = self.exports;

let tracker = null;
let lastFrame = -Infinity;
let delegate = 'GPU';
let frames = 0;
let gpuSamples = 0;
let gpuMs = 0;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const files = await FilesetResolver.forVisionTasks(base);
      const options = {
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      };
      try {
        tracker = await FaceLandmarker.createFromOptions(files, {
          ...options,
          baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate },
        });
      } catch {
        delegate = 'CPU';
        tracker = await FaceLandmarker.createFromOptions(files, {
          ...options,
          baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate },
        });
      }
      self.postMessage({ type: 'ready', delegate });
      self.setInterval(() => self.postMessage({ type: 'tick' }), 1000 / 30);
    } catch {
      self.postMessage({ type: 'error' });
    }
  } else if (data.type === 'frame') {
    try {
      const now = performance.now();
      if (tracker && data.timestamp - lastFrame >= 1000 / 30 - 2) {
        lastFrame = data.timestamp;
        const start = performance.now();
        const result = tracker.detectForVideo(data.frame, now);
        const elapsed = performance.now() - start;
        self.postMessage({
          type: 'result',
          elapsed,
          result: {
            faceLandmarks: result.faceLandmarks.length ? [[]] : [],
            faceBlendshapes: result.faceBlendshapes,
            facialTransformationMatrixes: result.facialTransformationMatrixes,
          },
        });
        if (delegate === 'GPU' && ++frames > 5) {
          gpuMs += elapsed;
          if (++gpuSamples === 8) {
            if (gpuMs / gpuSamples > 1000 / 15) {
              await tracker.setOptions({ baseOptions: { delegate: 'CPU' } });
              delegate = 'CPU';
              self.postMessage({ type: 'delegate', delegate });
            }
            gpuMs = 0;
            gpuSamples = 0;
          }
        }
      }
    } catch {
      self.postMessage({ type: 'error' });
    } finally {
      data.frame.close();
      self.postMessage({ type: 'consumed' });
    }
  }
};
