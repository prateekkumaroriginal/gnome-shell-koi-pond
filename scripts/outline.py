"""Turn stroked SVG paths into one filled path.

GNOME Shell recolours a symbolic icon by filling every shape in it, so a line drawing has to be given
to it as the filled outline of its strokes. This walks each path, breaks its curves into short straight
pieces, and covers every piece with a "capsule": a rectangle as wide as the stroke with a round end on
each side. All capsules wind the same way, so with the default fill rule they melt into the stroke.
Round caps and joins come out of that for free; no other kind is supported.
"""
import math, re

NUMBER = re.compile(r'\s*,?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)')
FLAG = re.compile(r'\s*,?\s*([01])')
COMMAND = re.compile(r'\s*([MmLlHhVvCcSsAaZz])')
ARGS = {'M': 2, 'L': 2, 'H': 1, 'V': 1, 'C': 6, 'S': 4, 'A': 7, 'Z': 0}


def _arc(p0, rx, ry, turn, large, sweep, p1):
    """Points along an elliptical arc from p0 to p1 (the SVG specification's endpoint form)."""
    if rx == 0 or ry == 0 or p0 == p1:
        return [p1]
    phi = math.radians(turn)
    cos, sin = math.cos(phi), math.sin(phi)
    dx, dy = (p0[0] - p1[0]) / 2, (p0[1] - p1[1]) / 2
    x, y = cos * dx + sin * dy, -sin * dx + cos * dy
    rx, ry = abs(rx), abs(ry)
    grow = x * x / (rx * rx) + y * y / (ry * ry)
    if grow > 1:
        rx, ry = rx * math.sqrt(grow), ry * math.sqrt(grow)
    top = max(0, rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x)
    k = math.sqrt(top / (rx * rx * y * y + ry * ry * x * x)) * (-1 if large == sweep else 1)
    cx, cy = k * rx * y / ry, -k * ry * x / rx
    centre = (cos * cx - sin * cy + (p0[0] + p1[0]) / 2, sin * cx + cos * cy + (p0[1] + p1[1]) / 2)
    start = math.atan2((y - cy) / ry, (x - cx) / rx)
    span = math.atan2((-y - cy) / ry, (-x - cx) / rx) - start
    if sweep and span < 0:
        span += 2 * math.pi
    elif not sweep and span > 0:
        span -= 2 * math.pi
    steps = max(2, math.ceil(abs(span) / math.radians(12)))
    points = []
    for i in range(1, steps + 1):
        a = start + span * i / steps
        ex, ey = rx * math.cos(a), ry * math.sin(a)
        points.append((cos * ex - sin * ey + centre[0], sin * ex + cos * ey + centre[1]))
    points[-1] = p1
    return points


def polylines(d, curve_steps=10):
    """The path as a list of polylines, one for each stretch of the pen."""
    lines, pos, start, last_control, at, command = [], (0.0, 0.0), (0.0, 0.0), None, 0, None
    while at < len(d):
        match = COMMAND.match(d, at)
        if match:
            command, at = match.group(1), match.end()
        elif not d[at:].strip():
            break
        elif command in 'Mm':            # further pairs after a move are lines
            command = 'L' if command == 'M' else 'l'
        relative, kind, values = command.islower(), command.upper(), []
        for n in range(ARGS[kind]):
            match = (FLAG if kind == 'A' and n in (3, 4) else NUMBER).match(d, at)
            values.append(float(match.group(1)))
            at = match.end()
        point = lambda x, y: (x + pos[0], y + pos[1]) if relative else (x, y)
        control = None
        if kind == 'M':
            pos = start = point(*values)
            lines.append([pos])
        elif kind == 'Z':
            lines[-1].append(start)
            pos = start
            lines.append([pos])
        elif kind in 'LHV':
            if kind == 'H':
                pos = (values[0] + (pos[0] if relative else 0), pos[1])
            elif kind == 'V':
                pos = (pos[0], values[0] + (pos[1] if relative else 0))
            else:
                pos = point(*values)
            lines[-1].append(pos)
        elif kind in 'CS':
            if kind == 'C':
                c1, c2, end = point(*values[0:2]), point(*values[2:4]), point(*values[4:6])
            else:
                c1 = (2 * pos[0] - last_control[0], 2 * pos[1] - last_control[1]) if last_control else pos
                c2, end = point(*values[0:2]), point(*values[2:4])
            for i in range(1, curve_steps + 1):
                t = i / curve_steps
                u = 1 - t
                lines[-1].append(tuple(u ** 3 * pos[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * end[k]
                                       for k in (0, 1)))
            pos, control = end, c2
        elif kind == 'A':
            end = point(*values[5:7])
            lines[-1].extend(_arc(pos, values[0], values[1], values[2], bool(values[3]), bool(values[4]), end))
            pos = end
        last_control = control
    return [line for line in lines if len(line) > 1]


def outline(paths, width):
    """One path whose fill is the strokes of `paths`, drawn `width` wide with round caps and joins."""
    r, parts = width / 2, []
    number = lambda value: f'{value:.2f}'.rstrip('0').rstrip('.')
    for d in paths:
        for line in polylines(d):
            for (x0, y0), (x1, y1) in zip(line, line[1:]):
                length = math.hypot(x1 - x0, y1 - y0)
                if length < 1e-6:
                    continue
                nx, ny = -(y1 - y0) / length * r, (x1 - x0) / length * r
                a, b, c, e = (x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)
                rr = number(r)
                parts.append(f'M{number(a[0])} {number(a[1])}L{number(b[0])} {number(b[1])}'
                             f'A{rr} {rr} 0 0 0 {number(c[0])} {number(c[1])}L{number(e[0])} {number(e[1])}'
                             f'A{rr} {rr} 0 0 0 {number(a[0])} {number(a[1])}Z')
    return ''.join(parts)
