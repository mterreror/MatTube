# -*- coding: utf-8 -*-
"""Crea una copia de un JAR reemplazando clases compiladas desde un directorio.

Uso:  python patch_newpipe.py entrada.jar directorio_clases salida.jar
Todas las clases .class dentro de directorio_clases se colocan en su ruta de paquete
reemplazando las que ya existan en el JAR original.
"""
import os
import sys
import zipfile


def main():
    if len(sys.argv) != 4:
        print('Uso: python patch_newpipe.py entrada.jar directorio_clases salida.jar')
        return 2
    src, classes_dir, dst = sys.argv[1], sys.argv[2], sys.argv[3]
    if os.path.dirname(dst):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.exists(dst):
        os.remove(dst)
    patched = {}
    for root, _dirs, files in os.walk(classes_dir):
        for f in files:
            if not f.endswith('.class'):
                continue
            full = os.path.join(root, f)
            rel = os.path.relpath(full, classes_dir).replace('\\', '/')
            patched[rel] = full
    zin = zipfile.ZipFile(src, 'r')
    zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
    for info in zin.infolist():
        name = info.filename.replace('\\', '/')
        if name in patched:
            continue
        if name.startswith('META-INF/') and name.upper().endswith(('.SF', '.RSA', '.DSA')):
            continue
        zi = zipfile.ZipInfo(name, date_time=info.date_time)
        zi.external_attr = info.external_attr
        zi.internal_attr = info.internal_attr
        zi.create_system = info.create_system
        zi.compress_type = zipfile.ZIP_DEFLATED
        zout.writestr(zi, zin.read(info.filename), compress_type=zipfile.ZIP_DEFLATED)
    for rel, full in sorted(patched.items()):
        with open(full, 'rb') as f:
            zout.writestr(rel, f.read(), compress_type=zipfile.ZIP_DEFLATED)
    zout.close()
    zin.close()
    print('patch_newpipe: %s -> %s (%d clases parcheadas)' % (os.path.basename(src), dst, len(patched)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
