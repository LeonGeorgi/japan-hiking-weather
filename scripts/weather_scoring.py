"""Shared, vectorized hiking assessment for terrain pixels and summits."""

from math import fsum

import numpy as np

from weather_config import ALL_FACTOR_MASK, HIKING_WEIGHTS

CURVES = {
    "wind": [[10, 100], [20, 80], [30, 50], [40, 20], [50, 0]],
    "gust": [[20, 100], [35, 80], [50, 50], [65, 20], [80, 0]],
    "rainTotal": [[.2, 100], [1, 85], [3, 65], [8, 40], [15, 10], [25, 0]],
    "rainPeak": [[.1, 100], [.5, 85], [1, 65], [2, 40], [5, 10], [10, 0]],
    "temperature": [[-20, 0], [-10, 25], [0, 65], [10, 100], [20, 100], [25, 80], [30, 40], [35, 0]],
    "visibility": [[50, 0], [200, 10], [1000, 50], [5000, 85], [10000, 100]],
}


def interpolate(value, curve):
    x, y = np.asarray(CURVES[curve], dtype=np.float64).T
    upper = np.searchsorted(x, value).clip(1, len(x) - 1)
    lower = upper - 1
    score = y[lower] + (y[upper] - y[lower]) * (value - x[lower]) / (x[upper] - x[lower])
    return np.where(value <= x[0], y[0], np.where(value >= x[-1], y[-1], score))


def geometric_score(factors, active_mask=ALL_FACTOR_MASK):
    # Curves produce factors in 0..100; missing inputs remain NaN.
    weights = [(key, weight) for index, (key, weight) in enumerate(HIKING_WEIGHTS.items()) if active_mask & (1 << index)]
    if not weights:
        return np.full_like(factors["wind"], np.nan, dtype=np.float64)
    total = fsum(weight for _, weight in weights)
    product = 1.0
    for key, weight in weights:
        product *= (np.asarray(factors[key], dtype=np.float64) / 100) ** (weight / total)
    # JavaScript Math.round rounds positive halves up; Python round does not.
    return np.where(product == 0, 0, np.maximum(1, np.floor(product * 100 + .5)))


def assess_weather(weather):
    # Preserve the old Number arithmetic after the meteorology's float32 rounding.
    w = {key: np.asarray(value, dtype=np.float64) for key, value in weather.items()}
    codes = w["codes"]
    warnings = {
        "thunderstorm": np.isin(codes, [95, 96, 97, 99]).any(axis=1),
        "freezingRain": np.isin(codes, [56, 57, 66, 67]).any(axis=1),
        "snow": (w["snowfall"] >= .1) | np.isin(codes, [71, 73, 75, 77, 85, 86]).any(axis=1),
        "snowCover": w["snowCover"] == 1,
        "wetCold": (w["temperatureMin"] <= 5) & (w["precipitation"] > .2),
    }
    wind = np.minimum(interpolate(w["windMax"], "wind"), interpolate(w["gustMax"], "gust"))
    rain = np.minimum(interpolate(w["precipitation"], "rainTotal"), interpolate(w["precipitationMax"], "rainPeak"))
    temperature = np.minimum(interpolate(w["feelsLikeMin"], "temperature"), interpolate(w["feelsLikeMax"], "temperature"))
    temperature = np.where(warnings["wetCold"], temperature * .7, temperature)
    temperature = np.where(np.isfinite(w["temperatureMin"]) & np.isfinite(w["precipitation"]), temperature, np.nan)
    visibility = interpolate(w["visibilityMin"], "visibility")
    assessments = []
    for allow_snow in [False, True]:
        known = np.isfinite(codes).all(axis=1)
        excluded = warnings["thunderstorm"] | warnings["freezingRain"]
        if not allow_snow:
            known &= np.isfinite(w["snowfall"]) & np.isfinite(w["snowCover"])
            excluded |= warnings["snow"] | warnings["snowCover"]
        precipitation = np.where(known, np.where(excluded & np.isfinite(rain), 0, rain), np.nan)
        factors = {"wind": wind, "rain": precipitation, "temperature": temperature, "visibility": visibility}
        scores = [geometric_score(factors, mask) for mask in range(ALL_FACTOR_MASK + 1)]
        assessments.append({"score": scores[ALL_FACTOR_MASK], "scores": scores, "factors": factors, "warnings": warnings})
    return assessments


def assessment_at(assessment, point):
    def number(value):
        return float(value) if np.isfinite(value) else None
    return {"score": number(assessment["score"][point]),
            "scores": [number(scores[point]) for scores in assessment["scores"]],
            "factors": {key: number(value[point]) for key, value in assessment["factors"].items()},
            "warnings": [key for key, present in assessment["warnings"].items() if present[point]]}
