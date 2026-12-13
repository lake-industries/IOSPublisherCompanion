# TouchDesigner network exporter for IOSPublisherCompanion.
#
# .toe/.tox files are binary and proprietary, so the bridge is TD's own
# Python API: run this INSIDE TouchDesigner to dump a network to JSON,
# then feed that JSON to src/schema/importTD.ts.
#
# Usage (Text DAT or textport):
#   import td_export
#   td_export.export_network(op('/project1'), 'C:/path/to/network.json')
#
# The output format is TDNetwork in src/schema/importTD.ts. Parameter
# names vary per TD version; the importer is best-effort and reports
# unmapped ops as placeholders rather than dropping them.

import json


def export_network(comp, out_path):
    """Dump comp's child operators and their wire connections to JSON."""
    ops = []
    conns = []
    for op in comp.children:
        params = {}
        try:
            for p in op.pars():
                try:
                    params[p.name] = p.eval()
                except Exception:
                    pass
        except Exception:
            pass
        try:
            family = type(op).__name__  # e.g. 'audiodeviceinCHOP'
        except Exception:
            family = ''
        ops.append({
            'name': op.name,
            'type': op.type,            # e.g. 'audioDeviceIn'
            'family': family,
            'x': op.nodeX,
            'y': op.nodeY,
            'params': params,
        })
        try:
            for i, inp in enumerate(op.inputs):
                if inp is not None:
                    conns.append({'from': inp.name, 'to': op.name, 'toPort': i})
        except Exception:
            pass

    data = {'operators': ops, 'connections': conns}
    with open(out_path, 'w') as f:
        json.dump(data, f, indent=2)
    print('Exported %d ops, %d connections -> %s' % (len(ops), len(conns), out_path))
