import {
  applyLogoToPng,
  applyLogoToSvg,
  createLogoGeometry,
} from './qrLogo.js';
import {
  createQrMatrix,
  createQrRenderPlan,
  getQrErrorCorrectionLevel,
  renderQrPlanToCanvas,
  renderQrPlanToSvg,
} from './qrRenderer.js';
import { hasScannableQrContrast } from './qrThemes.js';

export async function generateQrAssets(content, settings, { includePng = true, includeSvg = true } = {}) {
  if (!hasScannableQrContrast(settings.foreground, settings.background)) {
    throw new Error('Choose colors with at least 3:1 contrast to continue. Scan results vary by device and lighting.');
  }

  const logoEnabled = settings.logoEnabled && Boolean(settings.logoDataUrl);
  const matrix = createQrMatrix(content, getQrErrorCorrectionLevel(settings.logoEnabled, logoEnabled));
  const renderPlan = createQrRenderPlan(matrix, {
    size: settings.size,
    margin: settings.quietZone,
    style: settings.qrStyle,
  });
  const logoGeometry = logoEnabled ? createLogoGeometry(renderPlan, settings) : null;
  let pngDataUrl = '';
  if (includePng) {
    const plainPng = renderQrPlanToCanvas(
      renderPlan,
      settings.foreground,
      settings.background,
      { transparentBackground: settings.transparentBackground },
    ).toDataURL('image/png');
    pngDataUrl = logoEnabled
      ? await applyLogoToPng(plainPng, settings.logoDataUrl, logoGeometry)
      : plainPng;
  }

  let svgMarkup = '';
  let svgError = '';
  if (includeSvg) {
    try {
      const plainSvg = renderQrPlanToSvg(
        renderPlan,
        settings.foreground,
        settings.background,
        { transparentBackground: settings.transparentBackground },
      );
      svgMarkup = logoEnabled
        ? applyLogoToSvg(plainSvg, settings.logoDataUrl, logoGeometry)
        : plainSvg;
    } catch {
      svgError = 'The SVG version could not be created. You can still download the PNG.';
    }
  }

  return { pngDataUrl, svgMarkup, svgError };
}
