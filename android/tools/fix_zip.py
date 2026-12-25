# -*- coding: utf-8 -*-
"""Reescribe el APK para que Android pueda leer sus assets.

Problema: aapt2 (en Windows) escribe las rutas de los assets con barra invertida
("assets\\www\\index.html"). Android/WebView busca "assets/www/index.html" con
barras normales, por lo que file:///android_asset/www/index.html falla con
"Unable to open asset URL" y la app se queda en negro.

Este script copia el ZIP cambiando "\\" por "/" en todos los nombres y:
  - guarda resources.arsc SIN comprimir (ZIP_STORED), obligatorio para apps con
    targetSdk >= 30 (Android 11+, incluido Android 14);
  - conserva sin comprimir cualquier entrada que ya lo estuviera (iconos PNG, etc.);
  - el resto se comprime con DEFLATE.
Después, zipalign alinea resources.arsc a 4 bytes y apksigner firma el APK.

Uso:  python fix_zip.py entrada.apk salida.apk
"""
import sys
import zipfile
import os


def main():
    if len(sys.argv) != 3:
        print('Uso: python fix_zip.py entrada.apk salida.apk')
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    if os.path.exists(dst):
        os.remove(dst)
    zin = zipfile.ZipFile(src, 'r')
    zout = zipfile.ZipFile(dst, 'w')
    count = 0
    fixed_names = 0
    for info in zin.infolist():
        raw_name = info.filename
        name = raw_name.replace('\\', '/')
        if name != raw_name:
            fixed_names += 1
        data = zin.read(raw_name)
        zi = zipfile.ZipInfo(name, date_time=info.date_time)
        zi.external_attr = info.external_attr
        zi.internal_attr = info.internal_attr
        zi.create_system = info.create_system
        if name == 'resources.arsc' or info.compress_type == zipfile.ZIP_STORED:
            zi.compress_type = zipfile.ZIP_STORED
            zout.writestr(zi, data)
        else:
            zi.compress_type = zipfile.ZIP_DEFLATED
            zout.writestr(zi, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        count += 1
    zout.close()
    zin.close()
    print('fix_zip: %d entradas, %d nombres con "\\" corregidos -> %s' % (count, fixed_names, dst))
    return 0


if __name__ == '__main__':
    sys.exit(main())
