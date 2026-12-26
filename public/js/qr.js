const $ = id => document.getElementById(id);

export function showAttendanceLink(attendanceUrl) {
  const container = $("attendanceQrCode");
  $("attendanceQrUrl").textContent = attendanceUrl;
  const drawQr = () => {
    if (window.QRCode && container.dataset.url !== attendanceUrl) {
      container.replaceChildren();
      new window.QRCode(container, { text: attendanceUrl, width: 160, height: 160 });
      container.dataset.url = attendanceUrl;
    }
  };
  drawQr();
  window.addEventListener("load", drawQr, { once: true });
}
