from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from scripts.preprocess_plateau import iter_buildings, third_level_mesh, write_meshes


class PlateauPreprocessorTest(unittest.TestCase):
    def test_extracts_measured_height_and_writes_mesh_geojson(self) -> None:
        fixture = Path(__file__).parents[1] / "fixtures" / "building_sample.gml"
        buildings = list(iter_buildings([fixture], None, "EPSG:4326"))
        self.assertEqual(len(buildings), 1)
        self.assertEqual(buildings[0].building_id, "building-001")
        self.assertEqual(buildings[0].height, 31.4)
        self.assertEqual(buildings[0].height_source, "measuredHeight")
        self.assertEqual(buildings[0].footprint_source, "lod0FootPrint")

        with tempfile.TemporaryDirectory() as directory:
            counts = write_meshes(buildings, Path(directory))
            self.assertEqual(sum(counts.values()), 1)
            mesh_file = next(Path(directory).glob("*.geojson"))
            payload = json.loads(mesh_file.read_text(encoding="utf-8"))
            self.assertEqual(payload["features"][0]["properties"]["source"], "PLATEAU")

    def test_returns_expected_mesh_for_shinjuku(self) -> None:
        self.assertEqual(third_level_mesh((139.6991, 35.6908)), "53394525")


if __name__ == "__main__":
    unittest.main()
