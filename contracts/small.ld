/* Layout of the final build: no padding in the file, and every segment on a page of its own, since
   CKB-VM freezes the pages of the code and of the constants. */
ENTRY(_start)
SECTIONS {
  . = 0x10000 + SIZEOF_HEADERS;
  .rodata : { *(.rodata .rodata.* .srodata .srodata.*) }
  . = ALIGN(0x1000) + (. & 0xfff);
  .text : { *(.text .text.*) }
  . = ALIGN(0x1000) + (. & 0xfff);
  .data : { *(.data .data.* .sdata .sdata.*) }
  .bss : { *(.bss .bss.* .sbss .sbss.*) *(COMMON) }
  /DISCARD/ : { *(.eh_frame .eh_frame_hdr .comment .riscv.attributes) }
}
