.DELETE_ON_ERROR:
CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -pedantic-errors -fno-fast-math -ffp-contract=off
APP := runtime/kernel.c runtime/application.c runtime/cli.c
HEADERS := $(wildcard runtime/*.h)
SOURCES := $(wildcard src/*.kha compiler/*.cjs)
OUTPUTS := generated/application.inc generated/kernel.inc generated/varga.h \
           generated/kala.wasm generated/kernel.wasm generated/varga.wasm
.PHONY: all generate regenerate offline codec client native clean pages server

all: build/kala
generate: $(OUTPUTS)
# One compiler invocation emits all six artifacts, even under a parallel build.
$(OUTPUTS) &: $(SOURCES)
	node compiler/verify-grid.cjs
	node compiler/wasm.cjs
regenerate:
	$(MAKE) -B generate
	$(MAKE) offline
build:
	mkdir -p $@
build/kala: $(APP) $(HEADERS) $(OUTPUTS) | build
	$(CC) $(CFLAGS) $(APP) -lm -o $@
offline: Khagola-Offline.html
Khagola-Offline.html: $(OUTPUTS) khagola.mjs tools/bundle.cjs $(wildcard web/*.* web/icons/*.svg)
	node tools/bundle.cjs
client: build/libv16.so
build/libv16.so: runtime/client.c runtime/v16.c $(HEADERS) $(OUTPUTS) | build
	$(CC) $(CFLAGS) -fPIC -shared runtime/client.c runtime/v16.c -o $@
codec: all
	$(CC) $(CFLAGS) -fPIC -shared runtime/v16.c -o build/v16.so
native:
	$(MAKE) -C native/x86_64
clean:
	rm -rf build generated Khagola-Offline.html
	$(MAKE) -C native/x86_64 clean

pages: generate
	node tools/pages.mjs $(if $(REVISION),"$(REVISION)")

# Linux HTTP transport. Only the server gives each worker its own engine state.
server: build/khagola-server
build/renderer.inc build/renderer.bin &: server/pack.mjs $(wildcard web/*.* web/icons/*.svg) | build
	node server/pack.mjs
build/khagola-server: server/main.c server/renderer.S build/renderer.inc build/renderer.bin runtime/kernel.c runtime/application.c $(HEADERS) $(OUTPUTS) | build
	$(CC) $(CPPFLAGS) $(CFLAGS) -DKH_SERVER -pthread $(filter %.c %.S,$^) $(LDFLAGS) -lmicrohttpd -lm -o $@
