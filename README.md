# LiveAvatar Desktop

**English** | [Tiếng Việt](#tiếng-việt)

---

![LiveAvatar Desktop Screenshot](docs/screenshot.png)

## English

A desktop VTuber live software built with Electron + React + TypeScript. Display your `.mavatar` character as a customizable corner overlay while streaming or recording.
> *Yuki* is an original character created by me using [mesh-avatar-studio] by shinshin86. LiveAvatar is a desktop player to bring her to life.

### Features

- 🎭 Load and display `.mavatar` characters in real time
- 📸 Face tracking via MediaPipe (webcam-based)
- 🪟 Transparent corner overlay window mode
- 💡 Lighting controls for avatar appearance
- 🌐 Stream output via local HTTP (`stream.html`)
- 🌍 i18n support (Vietnamese / English)

### Tech Stack

| Layer | Technology |
|-------|-----------|
| UI | React 19, TypeScript |
| Desktop | Electron 41 |
| Bundler | Vite 6 |
| Face Tracking | MediaPipe Tasks Vision |
| Avatar Render | mesh-avatar |
| Testing | Vitest |

### Requirements

- Node.js 18+
- npm 9+

### Getting Started

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Build for production
npm run build

# Run built app
npm run preview
```

### Project Structure

```
LiveAvatar/
├── electron/           # Electron main process & preload
├── src/
│   ├── components/     # React UI components
│   ├── live/           # Avatar, tracking, media logic
│   ├── App.tsx         # Main application
│   └── stream.ts       # Stream output logic
├── vendor/             # Bundled vendor assets
├── stream.html         # Browser-accessible stream overlay
└── index.html          # Main entry point
```

### Running Tests

```bash
npm test
```

---

## Tiếng Việt

Phần mềm VTuber desktop được xây dựng với Electron + React + TypeScript. Hiển thị nhân vật `.mavatar` của bạn dưới dạng overlay góc màn hình có thể tùy chỉnh khi stream hoặc quay video.

### Tính năng

- 🎭 Tải và hiển thị nhân vật `.mavatar` theo thời gian thực
- 📸 Theo dõi khuôn mặt qua MediaPipe (sử dụng webcam)
- 🪟 Chế độ cửa sổ overlay góc trong suốt
- 💡 Điều chỉnh ánh sáng cho nhân vật
- 🌐 Xuất stream qua HTTP cục bộ (`stream.html`)
- 🌍 Hỗ trợ đa ngôn ngữ (Tiếng Việt / Tiếng Anh)

### Công nghệ sử dụng

| Tầng | Công nghệ |
|------|-----------|
| Giao diện | React 19, TypeScript |
| Desktop | Electron 41 |
| Bundler | Vite 6 |
| Nhận diện khuôn mặt | MediaPipe Tasks Vision |
| Render avatar | mesh-avatar |
| Kiểm thử | Vitest |

### Yêu cầu

- Node.js 18+
- npm 9+

### Bắt đầu nhanh

```bash
# Cài đặt dependencies
npm install

# Chạy ở chế độ phát triển
npm run dev

# Build cho production
npm run build

# Chạy ứng dụng đã build
npm run preview
```

### Cấu trúc dự án

```
LiveAvatar/
├── electron/           # Tiến trình chính Electron & preload
├── src/
│   ├── components/     # Các component React
│   ├── live/           # Logic avatar, tracking, media
│   ├── App.tsx         # Ứng dụng chính
│   └── stream.ts       # Logic xuất stream
├── vendor/             # Thư viện bên thứ ba đã đóng gói
├── stream.html         # Overlay stream cho trình duyệt
└── index.html          # Điểm vào chính
```

### Chạy kiểm thử

```bash
npm test
```

---

## License

MIT
