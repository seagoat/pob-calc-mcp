#!/usr/bin/env python3
"""
ABI-exact headless LuaJIT host for Path of Building (PoB1 & PoB2).
Loads PoB's own runtime/lua51.dll via ctypes so all bundled native C modules
(lzip.dll, re2.dll, lua-utf8.dll, zlib1.dll, zstd.dll) share the exact same ABI.

Usage:
  python -u pob_worker_host.py <pob_root> <worker_lua_path> [game]
"""

import ctypes
import os
import sys


def main() -> int:
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: pob_worker_host.py <pob_root> <worker_lua_path> [game]\n")
        return 2

    pob_root = os.path.abspath(sys.argv[1])
    worker_lua = os.path.abspath(sys.argv[2])
    game = sys.argv[3] if len(sys.argv) > 3 else "poe1"

    runtime_dir = os.path.join(pob_root, "runtime")
    src_dir = os.path.join(pob_root, "src")

    if not os.path.isdir(src_dir):
        sys.stderr.write(f"PoB src directory not found: {src_dir}\n")
        return 2

    if os.name == "nt":
        dll_path = os.path.join(runtime_dir, "lua51.dll")
        if not os.path.isfile(dll_path):
            sys.stderr.write(f"PoB lua51.dll not found: {dll_path}\n")
            return 2
        if hasattr(os, "add_dll_directory"):
            os.add_dll_directory(runtime_dir)
        os.environ["PATH"] = runtime_dir + os.pathsep + os.environ.get("PATH", "")
        cpath_ext = "dll"
    else:
        # On Linux/macOS prefer libluajit-5.1 or lua51 in runtime_dir
        dll_path = os.path.join(runtime_dir, "libluajit-5.1.so")
        if not os.path.isfile(dll_path):
            dll_path = "libluajit-5.1.so.2"
        cpath_ext = "so"

    os.environ["LUA_PATH"] = (
        os.path.join(runtime_dir, "lua", "?.lua")
        + ";"
        + os.path.join(runtime_dir, "lua", "?", "init.lua")
        + ";"
        + os.path.join(src_dir, "?.lua")
        + ";;"
    )
    os.environ["LUA_CPATH"] = os.path.join(runtime_dir, f"?.{cpath_ext}") + ";;"
    os.environ["POB_GAME"] = game
    os.environ["POB_ROOT"] = pob_root
    os.environ["POB_WORKER_LUA"] = worker_lua

    os.chdir(src_dir)

    lua = ctypes.CDLL(dll_path)
    lua.luaL_newstate.restype = ctypes.c_void_p
    lua.luaL_openlibs.argtypes = [ctypes.c_void_p]
    lua.luaL_loadfile.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    lua.luaL_loadfile.restype = ctypes.c_int
    lua.lua_pcall.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int]
    lua.lua_pcall.restype = ctypes.c_int
    lua.lua_tolstring.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
    lua.lua_tolstring.restype = ctypes.c_char_p
    lua.lua_close.argtypes = [ctypes.c_void_p]

    L = lua.luaL_newstate()
    if not L:
        sys.stderr.write("Failed to create Lua state\n")
        return 1
    lua.luaL_openlibs(L)

    rc = lua.luaL_loadfile(L, worker_lua.encode("utf-8"))
    if rc != 0:
        err = lua.lua_tolstring(L, -1, None)
        sys.stderr.write(f"Lua loadfile error: {err.decode('utf-8', 'replace') if err else rc}\n")
        lua.lua_close(L)
        return 1

    rc = lua.lua_pcall(L, 0, 0, 0)
    if rc != 0:
        err = lua.lua_tolstring(L, -1, None)
        sys.stderr.write(f"Lua runtime error: {err.decode('utf-8', 'replace') if err else rc}\n")
        lua.lua_close(L)
        return 1

    lua.lua_close(L)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
