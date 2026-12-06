#!/usr/bin/env python3
"""Convert PLATEAU CityGML buildings into mesh-partitioned lightweight GeoJSON.

The parser intentionally matches CityGML elements by local name so that a dataset's
declared schema/namespace remains the source of truth. It prefers measuredHeight,
then derives a relative height from LOD1 Z values, and marks every fallback.
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Iterator

from lxml import etree
from pyproj import CRS, Transformer


Coordinate = tuple[float, float]


@dataclass(frozen=True)
class ParsedRing:
    coordinates: list[tuple[float, float, float | None]]
    source_crs: str


@dataclass(frozen=True)
class Building:
    building_id: str
    height: float
    height_source: str
    footprint_source: str
    source_crs: str
    footprint: list[Coordinate]


def local_name(element: etree._Element) -> str:
    return etree.QName(element).localname


def epsg_from_srs_name(value: str) -> str:
    match = re.search(r"EPSG(?:/0/|::|:)(\d+)$", value, flags=re.IGNORECASE)
    if match:
        return f"EPSG:{match.group(1)}"
    return value


def find_srs_name(element: etree._Element, fallback: str | None) -> str:
    cursor: etree._Element | None = element
    while cursor is not None:
        value = cursor.get("srsName")
        if value:
            return epsg_from_srs_name(value)
        cursor = cursor.getparent()
    if fallback:
        return fallback
    raise ValueError("Geometry has no srsName; pass --source-crs after verifying dataset metadata.")


def parse_pos_list(element: etree._Element, fallback_crs: str | None) -> ParsedRing:
    values = [float(value) for value in (element.text or "").split()]
    dimension_value = element.get("srsDimension")
    if dimension_value is None:
        parent = element.getparent()
        dimension_value = parent.get("srsDimension") if parent is not None else None
    dimension = int(dimension_value) if dimension_value else (3 if len(values) % 3 == 0 else 2)
    if dimension not in (2, 3) or len(values) % dimension:
        raise ValueError(f"Invalid gml:posList dimension ({dimension}) for {len(values)} values.")
    coordinates: list[tuple[float, float, float | None]] = []
    for index in range(0, len(values), dimension):
        z_value = values[index + 2] if dimension == 3 else None
        coordinates.append((values[index], values[index + 1], z_value))
    return ParsedRing(coordinates, find_srs_name(element, fallback_crs))


def candidate_pos_lists(building: etree._Element, geometry_name: str) -> list[etree._Element]:
    expression = f".//*[local-name()='{geometry_name}']//*[local-name()='posList']"
    return list(building.xpath(expression))


def select_footprint(building: etree._Element, fallback_crs: str | None) -> tuple[ParsedRing, str]:
    for geometry_name, source_name in (
        ("lod0FootPrint", "lod0FootPrint"),
        ("lod0RoofEdge", "lod0RoofEdge"),
        ("lod0MultiSurface", "lod0MultiSurface"),
    ):
        for element in candidate_pos_lists(building, geometry_name):
            ring = parse_pos_list(element, fallback_crs)
            if len(ring.coordinates) >= 4:
                return ring, source_name

    lod1_rings: list[ParsedRing] = []
    for element in candidate_pos_lists(building, "lod1Solid"):
        ring = parse_pos_list(element, fallback_crs)
        if len(ring.coordinates) >= 4 and all(point[2] is not None for point in ring.coordinates):
            lod1_rings.append(ring)
    if lod1_rings:
        return min(lod1_rings, key=lambda ring: sum(point[2] or 0 for point in ring.coordinates) / len(ring.coordinates)), "lod1Solid-bottom"
    raise ValueError("Building has no usable LOD0 footprint/roof edge or LOD1 bottom ring.")


def extract_height(building: etree._Element, fallback_crs: str | None) -> tuple[float, str]:
    measured_values = building.xpath(".//*[local-name()='measuredHeight']/text()")
    for value in measured_values:
        try:
            height = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(height) and height > 0:
            return height, "measuredHeight"

    z_values: list[float] = []
    for element in candidate_pos_lists(building, "lod1Solid"):
        for _, _, z_value in parse_pos_list(element, fallback_crs).coordinates:
            if z_value is not None and math.isfinite(z_value):
                z_values.append(z_value)
    if z_values and max(z_values) > min(z_values):
        return max(z_values) - min(z_values), "lod1-z-range"
    return 10.0, "estimated-default-10m"


def axis_order_for_source(first: float, second: float, source_crs: CRS) -> tuple[float, float]:
    # PLATEAU geographic CityGML commonly serializes latitude, longitude, height.
    if source_crs.is_geographic and 20 <= first <= 50 and 120 <= second <= 155:
        return second, first
    return first, second


def transform_ring(ring: ParsedRing, target_crs: str) -> list[Coordinate]:
    source = CRS.from_user_input(ring.source_crs)
    transformer = Transformer.from_crs(source, target_crs, always_xy=True)
    transformed: list[Coordinate] = []
    for first, second, _ in ring.coordinates:
        x_value, y_value = axis_order_for_source(first, second, source)
        longitude, latitude = transformer.transform(x_value, y_value)
        transformed.append((round(longitude, 8), round(latitude, 8)))
    if transformed and transformed[0] != transformed[-1]:
        transformed.append(transformed[0])
    return transformed


def extract_building(element: etree._Element, source_crs: str | None, target_crs: str) -> Building:
    identifier = (
        element.get("{http://www.opengis.net/gml}id")
        or element.get("{http://www.opengis.net/gml/3.2}id")
        or element.get("id")
        or "unknown-building"
    )
    ring, footprint_source = select_footprint(element, source_crs)
    height, height_source = extract_height(element, source_crs)
    return Building(
        building_id=identifier,
        height=round(height, 2),
        height_source=height_source,
        footprint_source=footprint_source,
        source_crs=ring.source_crs,
        footprint=transform_ring(ring, target_crs),
    )


def iter_buildings(paths: Iterable[Path], source_crs: str | None, target_crs: str) -> Iterator[Building]:
    for path in paths:
        context = etree.iterparse(str(path), events=("end",), huge_tree=True, recover=False)
        for _, element in context:
            if local_name(element) != "Building":
                continue
            try:
                yield extract_building(element, source_crs, target_crs)
            except ValueError as error:
                print(json.dumps({"level": "warning", "file": str(path), "message": str(error)}, ensure_ascii=False))
            finally:
                element.clear()
                while element.getprevious() is not None:
                    del element.getparent()[0]


def third_level_mesh(coordinate: Coordinate) -> str:
    longitude, latitude = coordinate
    latitude_base = math.floor(latitude * 1.5)
    longitude_base = math.floor(longitude) - 100
    latitude_remainder = latitude * 1.5 - latitude_base
    longitude_remainder = longitude - math.floor(longitude)
    latitude_second = math.floor(latitude_remainder * 8)
    longitude_second = math.floor(longitude_remainder * 8)
    latitude_third = math.floor((latitude_remainder * 8 - latitude_second) * 10)
    longitude_third = math.floor((longitude_remainder * 8 - longitude_second) * 10)
    return f"{latitude_base:02d}{longitude_base:02d}{latitude_second}{longitude_second}{latitude_third}{longitude_third}"


def building_feature(building: Building) -> dict[str, object]:
    return {
        "type": "Feature",
        "id": building.building_id,
        "properties": {
            "id": building.building_id,
            "height": building.height,
            "heightSource": building.height_source,
            "footprintSource": building.footprint_source,
            "source": "PLATEAU",
            "sourceCrs": building.source_crs,
        },
        "geometry": {"type": "Polygon", "coordinates": [[list(point) for point in building.footprint]]},
    }


def write_meshes(buildings: Iterable[Building], output_directory: Path) -> dict[str, int]:
    meshes: dict[str, list[dict[str, object]]] = defaultdict(list)
    for building in buildings:
        points = building.footprint[:-1] or building.footprint
        centroid = (
            sum(point[0] for point in points) / len(points),
            sum(point[1] for point in points) / len(points),
        )
        meshes[third_level_mesh(centroid)].append(building_feature(building))

    output_directory.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}
    for mesh, features in sorted(meshes.items()):
        payload = {"type": "FeatureCollection", "features": features}
        (output_directory / f"{mesh}.geojson").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
        counts[mesh] = len(features)
    (output_directory / "manifest.json").write_text(
        json.dumps({"schemaVersion": 1, "meshes": counts}, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return counts


def input_files(values: list[str]) -> list[Path]:
    files: list[Path] = []
    for value in values:
        path = Path(value)
        files.extend(sorted(path.rglob("*.gml")) if path.is_dir() else [path])
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+", help="CityGML file(s) or directories")
    parser.add_argument("--output", required=True, type=Path, help="Output directory for mesh GeoJSON")
    parser.add_argument("--source-crs", help="Fallback CRS used only when the geometry omits srsName")
    parser.add_argument("--target-crs", default="EPSG:4326")
    arguments = parser.parse_args()
    files = input_files(arguments.inputs)
    if not files:
        parser.error("No .gml files found.")
    counts = write_meshes(iter_buildings(files, arguments.source_crs, arguments.target_crs), arguments.output)
    print(json.dumps({"status": "ok", "files": len(files), "meshes": counts}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
