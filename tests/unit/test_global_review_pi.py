"""Global review 2026-11-22, area PI (the page as the user works in it): what of its findings a Python test can hold. The page's own
(a bit of a bus in a group dropped by setState, undo after a reload, the cursor's field) are playwright repros kept with the report."""
import os, sys, unittest

from . import helpers as H

sys.path.insert(0, H.TOOLS)
import common  # noqa: E402


class TypedTimes(unittest.TestCase):
    def test_whole_units_are_exact(self):
        """What already holds: a time typed in the dump's own unit is that many ps."""
        for k in range(5, 100000, 10):
            self.assertEqual(common.parse_time(f'{k}ns'), k * 1000)

    # fixed: B-11
    def test_a_time_with_a_fraction_is_the_edge(self):
        """PI-10: "1.005us" is 1004999.9999999999 ps (float product), a hair before the edge at 1005 ns: the cursor put there
        (viewedit / view_edit `cursor`, a marker's `t`; the page's parseT does the same) reads the value BEFORE the edge
        while every readout says 1.005 µs. 298 of the 10000 rising edges of a 10 ns clock up to 100 µs."""
        bad = [k for k in range(5, 100000, 10) if common.parse_time(f'{k / 1000}us') != k * 1000]
        self.assertEqual(bad, [])


if __name__ == '__main__':
    unittest.main()
