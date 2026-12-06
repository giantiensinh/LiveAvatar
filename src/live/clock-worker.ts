const timer = setInterval(() => {
  self.postMessage(0);
}, 1000 / 30);

self.addEventListener('close', () => clearInterval(timer));
