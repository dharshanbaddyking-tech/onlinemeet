(function () {
  class CollaborativeWhiteboard {
    constructor(canvasId, sendFn) {
      this.canvas = document.getElementById(canvasId);
      this.ctx = this.canvas.getContext('2d');
      this.sendFn = sendFn;
      this.drawing = false;
      this.tool = 'pen';
      this.color = '#2563eb';
      this.size = 4;
      this.lastX = 0;
      this.lastY = 0;

      this.initCanvas();
      this.bindEvents();
    }

    initCanvas() {
      this.resizeCanvas(false);
      this.fillWhite();
      window.addEventListener('resize', () => this.resizeCanvas(true));
    }

    fillWhite() {
      this.ctx.save();
      this.ctx.fillStyle = '#ffffff';
      this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      this.ctx.restore();
    }

    resizeCanvas(preserve) {
      const parent = this.canvas.parentElement;
      if (!parent || parent.clientWidth === 0 || parent.clientHeight === 0) return;

      let snapshot = null;
      if (preserve && this.canvas.width > 0 && this.canvas.height > 0) {
        snapshot = this.canvas.toDataURL();
      }

      this.canvas.width = parent.clientWidth;
      this.canvas.height = parent.clientHeight;
      this.fillWhite();

      if (snapshot) {
        const img = new Image();
        img.onload = () => this.ctx.drawImage(img, 0, 0, this.canvas.width, this.canvas.height);
        img.src = snapshot;
      }
    }

    getNormCoords(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      };
    }

    drawSegment(x0, y0, x1, y1, color, size, tool) {
      const w = this.canvas.width;
      const h = this.canvas.height;
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.moveTo(x0 * w, y0 * h);
      this.ctx.lineTo(x1 * w, y1 * h);
      this.ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : color;
      this.ctx.lineWidth = tool === 'eraser' ? size * 3 : size;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.stroke();
      this.ctx.restore();
    }

    drawText(x, y, text, color, size) {
      const w = this.canvas.width;
      const h = this.canvas.height;
      this.ctx.save();
      this.ctx.fillStyle = color;
      this.ctx.font = `600 ${Math.max(14, size * 3)}px Inter, sans-serif`;
      this.ctx.fillText(text, x * w, y * h);
      this.ctx.restore();
    }

    clearLocal() {
      this.fillWhite();
    }

    bindEvents() {
      this.canvas.addEventListener('pointerdown', (e) => {
        const pos = this.getNormCoords(e);
        if (this.tool === 'text') {
          const text = prompt('Enter note text:');
          if (text && text.trim()) {
            const clean = text.trim().slice(0, 120);
            this.drawText(pos.x, pos.y, clean, this.color, this.size);
            this.sendFn('whiteboard_text', {
              x: pos.x,
              y: pos.y,
              text: clean,
              color: this.color,
              size: this.size,
            });
          }
          return;
        }
        this.drawing = true;
        this.lastX = pos.x;
        this.lastY = pos.y;
        this.canvas.setPointerCapture(e.pointerId);
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (!this.drawing) return;
        const pos = this.getNormCoords(e);
        this.drawSegment(this.lastX, this.lastY, pos.x, pos.y, this.color, this.size, this.tool);
        this.sendFn('whiteboard_draw', {
          x0: this.lastX,
          y0: this.lastY,
          x1: pos.x,
          y1: pos.y,
          color: this.color,
          size: this.size,
          tool: this.tool,
        });
        this.lastX = pos.x;
        this.lastY = pos.y;
      });

      const stopDrawing = () => {
        this.drawing = false;
      };
      this.canvas.addEventListener('pointerup', stopDrawing);
      this.canvas.addEventListener('pointercancel', stopDrawing);

      document.getElementById('wbColor').addEventListener('input', (e) => {
        this.color = e.target.value;
      });
      document.getElementById('wbSize').addEventListener('input', (e) => {
        this.size = parseInt(e.target.value, 10) || 4;
      });

      document.querySelectorAll('.wb-tool').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.wb-tool').forEach((b) => b.classList.remove('active', 'btn-primary'));
          btn.classList.add('active', 'btn-primary');
          this.tool = btn.dataset.tool;
        });
      });

      document.getElementById('wbClearBtn').addEventListener('click', () => {
        this.clearLocal();
        this.sendFn('whiteboard_clear', {});
      });

      document.getElementById('wbSaveBtn').addEventListener('click', () => {
        const link = document.createElement('a');
        link.download = `whiteboard-${window.MEETING_CONFIG.meetingId}.png`;
        link.href = this.canvas.toDataURL('image/png');
        link.click();
      });
    }

    handleRemote(type, payload) {
      if (type === 'whiteboard_draw') {
        this.drawSegment(
          payload.x0,
          payload.y0,
          payload.x1,
          payload.y1,
          payload.color,
          payload.size,
          payload.tool
        );
      } else if (type === 'whiteboard_text') {
        this.drawText(payload.x, payload.y, payload.text, payload.color, payload.size);
      } else if (type === 'whiteboard_clear') {
        this.clearLocal();
      }
    }
  }

  window.CollaborativeWhiteboard = CollaborativeWhiteboard;
})();
