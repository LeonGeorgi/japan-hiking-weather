"""Daily IMS snow cover, cropped to Japan and cached for the weather import."""

import datetime as dt
import gzip
import io
import re
import shutil
import tempfile
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import Affine
from rasterio.warp import transform, transform_bounds
from rasterio.windows import Window, from_bounds

from weather_config import NATIVE_GRID_BOUNDS

BASE = "https://noaadata.apps.nsidc.org/NOAA/G02156/GIS/1km/"


class SnowCover:
    def __init__(self, date, values, affine, crs):
        self.date, self.values, self.affine, self.crs = date, values, affine, crs

    def sample(self, latitude, longitude):
        x, y = transform("EPSG:4326", self.crs, longitude, latitude)
        columns, rows = ~self.affine @ (np.asarray(x), np.asarray(y))
        columns, rows = np.floor(columns).astype(int), np.floor(rows).astype(int)
        inside = (rows >= 0) & (rows < self.values.shape[0]) & (columns >= 0) & (columns < self.values.shape[1])
        result = np.full(len(latitude), np.nan, dtype=np.float32)
        values = self.values[rows[inside], columns[inside]]
        # IMS: 2 = snow-free land, 4 = snow-covered land. Water/missing stays unknown.
        result[inside] = np.where(values == 4, 1, np.where(values == 2, 0, np.nan))
        return result


async def load_snow_cover(session, cache, today):
    for year in [today.year, today.year - 1]:
        url = BASE + f"{year}/"
        async with session.get(url) as response:
            if response.status == 404:
                continue
            response.raise_for_status()
            files = re.findall(r'href="(ims(\d{7})_1km_GIS_v[\d.]+\.tif\.gz)"', await response.text())
        if files:
            break
    else:
        raise RuntimeError("No IMS snow cover available")
    name, stamp = max(files)
    date = dt.datetime.strptime(stamp, "%Y%j").date()
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / name.replace(".tif.gz", ".npz")
    if not target.exists():
        async with session.get(url + name) as response:
            response.raise_for_status()
            body = await response.read()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "snow.tif"
            with gzip.GzipFile(fileobj=io.BytesIO(body)) as source, path.open("wb") as output:
                shutil.copyfileobj(source, output)
            with rasterio.open(path) as source:
                bounds = NATIVE_GRID_BOUNDS
                projected = transform_bounds("EPSG:4326", source.crs, bounds["west"], bounds["south"], bounds["east"], bounds["north"])
                window = from_bounds(*projected, source.transform)
                window = Window(np.floor(window.col_off), np.floor(window.row_off), np.ceil(window.width) + 2, np.ceil(window.height) + 2)
                values = source.read(1, window=window)
                affine, crs = source.window_transform(window), source.crs.to_wkt()
        temporary = target.with_suffix(".tmp")
        with temporary.open("wb") as output:
            np.savez_compressed(output, values=values, affine=tuple(affine)[:6], crs=crs)
        temporary.replace(target)
        print(f"Loaded IMS snow cover for {date}; downloaded {len(body) / 1e6:.1f} MB.", flush=True)
    with np.load(target) as stored:
        return SnowCover(date, stored["values"], Affine(*stored["affine"]), str(stored["crs"]))
