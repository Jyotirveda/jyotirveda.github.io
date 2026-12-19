.PHONY: pages clean

pages:
	node compiler/verify-grid.cjs
	node compiler/wasm.cjs
	node tools/pages.mjs "$(REVISION)"

clean:
	rm -rf build generated
