// Radiation and reference evapotranspiration, following FAO Irrigation and Drainage
// Paper 56 (Allen, Pereira, Raes and Smith, 1998).

const GSC = 0.082; // solar constant, MJ m-2 min-1

// Extraterrestrial radiation Ra (MJ m-2 d-1). FAO-56 eqs. 21 to 25.
export function extraterrestrialRadiation(latDeg, doy) {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos(((2 * Math.PI) / 365) * doy);
  const delta = 0.409 * Math.sin(((2 * Math.PI) / 365) * doy - 1.39);
  const x = Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta)));
  const ws = Math.acos(x);
  return (
    ((24 * 60) / Math.PI) *
    GSC *
    dr *
    (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws))
  );
}

// Solar radiation from temperature range, FAO-56 eq. 50 (Hargreaves radiation formula),
// capped at clear-sky radiation Rso (eq. 37).
export function solarFromTempRange(tmax, tmin, ra, elevM = 0, kRs = 0.16) {
  const rs = kRs * Math.sqrt(Math.max(0, tmax - tmin)) * ra;
  const rso = (0.75 + 2e-5 * elevM) * ra;
  return Math.max(0.05 * ra, Math.min(rs, rso));
}

// Hargreaves and Samani (1985) reference ET, FAO-56 eq. 52. mm d-1.
export function et0Hargreaves(tmax, tmin, ra) {
  const tmean = (tmax + tmin) / 2;
  const v = 0.0023 * 0.408 * ra * (tmean + 17.8) * Math.sqrt(Math.max(0, tmax - tmin));
  return Math.max(0, v);
}
