# -*- coding: utf-8 -*-
"""Crea una copia de un JAR reemplazando una clase concreta.

Uso:  python patch_newpipe.py entrada.jar Clase.class salida.jar
La clase se coloca en su ruta de paquete (org/schabi/newpipe/extractor/utils/Utils.class).
"""
import os
import sys
import zipfile


CLASS_ENTRY = 'org/schabi/newpipe/extractor/utils/Utils.class'


def main():
    if len(sys.argv) != 4:
        print('Uso: python patch_newpipe.py entrada.jar Utils.class salida.jar')
        return 2
    src, class_file, dst = sys.argv[1], sys.argv[2], sys.argv[3]
    if os.path.dirname(dst):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
    if os.path.exists(dst):
        os.remove(dst)
    zin = zipfile.ZipFile(src, 'r')
    zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
    for info in zin.infolist():
        name = info.filename.replace('\\', '/')
        if name == CLASS_ENTRY:
            continue
        if name.startswith('META-INF/') and name.upper().endswith(('.SF', '.RSA', '.DSA')):
            continue
        zi = zipfile.ZipInfo(name, date_time=info.date_time)
        zi.external_attr = info.external_attr
        zi.internal_attr = info.internal_attr
        zi.create_system = info.create_system
        zi.compress_type = zipfile.ZIP_DEFLATED
        zout.writestr(zi, zin.read(info.filename), compress_type=zipfile.ZIP_DEFLATED)
    with open(class_file, 'rb') as f:
        zout.writestr(CLASS_ENTRY, f.read(), compress_type=zipfile.ZIP_DEFLATED)
    zout.close()
    zin.close()
    print('patch_newpipe: %s -> %s' % (os.path.basename(src), dst))
    return 0


if __name__ == '__main__':
    sys.exit(main())
