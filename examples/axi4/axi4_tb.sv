/*
================================================================================
  axi4_tb
  A small AXI4 system for the WaveLens demo page: a master, a crossbar, a RAM
  that takes bursts and a register block.
================================================================================

    Description:
      The testbench hands the master one burst at a time (cmd_*); the master
      runs a write and a read at once, the crossbar routes each by its
      address, the slaves answer:

        axi4_master  one write burst and one read burst at a time (AW, W
                     beats, B; AR, R beats), INCR bursts of 32-bit words,
                     always ready for B and R
        axi4_xbar    one master port, two slaves: address bit 14 picks
                     the registers (0x4000), else the RAM; the write and
                     the read each keep the slave of their burst
        axi4_ram     256 words, single beats and bursts; AWREADY a cycle late, WREADY and
                     RVALID drop on some cycles (an LFSR), the read data
                     two cycles after AR
        axi4_regs    CTRL 0x4000, STATUS 0x4004 (read-only), IRQ 0x4008
                     (drives irq), ID 0x400C (read-only); single beats; a
                     write to a read-only register or any access outside
                     the four answers SLVERR
        axi4_soc     the four, wired
        axi4_tb      clock, reset, single accesses and bursts of 2, 4
                     and 8 with long idle stretches between them, the dump

      The assertions are in axi4.sva (bound to axi4_master).

    Build:  make example EX=axi4 (Verilator --binary --timing --trace)
            +trace turns the dump on, +dump=FILE names it.
*/

`timescale 1ns/1ps

//==============================================================================
// Master: one write burst and one read burst at a time
//==============================================================================

module axi4_master (
    input  logic        aclk,
    input  logic        aresetn,
    input  logic        cmd_valid,              // a burst asked, held until cmd_ready
    output logic        cmd_ready,              // its engine (write or read) is free
    input  logic        cmd_write,
    input  logic [15:0] cmd_addr,
    input  logic [7:0]  cmd_len,                // beats - 1, as AxLEN
    input  logic [3:0]  cmd_id,
    input  logic [31:0] cmd_data,               // the first beat's data, +1 a beat
    output logic        err,                    // sticky: a response other than OKAY
    output logic [3:0]  m_axi_awid,
    output logic [15:0] m_axi_awaddr,
    output logic [7:0]  m_axi_awlen,
    output logic [2:0]  m_axi_awsize,
    output logic [1:0]  m_axi_awburst,
    output logic        m_axi_awvalid,
    input  logic        m_axi_awready,
    output logic [31:0] m_axi_wdata,
    output logic [3:0]  m_axi_wstrb,
    output logic        m_axi_wlast,
    output logic        m_axi_wvalid,
    input  logic        m_axi_wready,
    input  logic [3:0]  m_axi_bid,
    input  logic [1:0]  m_axi_bresp,
    input  logic        m_axi_bvalid,
    output logic        m_axi_bready,
    output logic [3:0]  m_axi_arid,
    output logic [15:0] m_axi_araddr,
    output logic [7:0]  m_axi_arlen,
    output logic [2:0]  m_axi_arsize,
    output logic [1:0]  m_axi_arburst,
    output logic        m_axi_arvalid,
    input  logic        m_axi_arready,
    input  logic [3:0]  m_axi_rid,
    input  logic [31:0] m_axi_rdata,
    input  logic [1:0]  m_axi_rresp,
    input  logic        m_axi_rlast,
    input  logic        m_axi_rvalid,
    output logic        m_axi_rready
);
    logic       w_busy;                         // a write burst from AW to B
    logic       r_busy;                         // a read burst from AR to the last R
    logic [7:0] w_left;                         // W beats still to send after this one
    logic       take;                           // a command accepted this cycle

    // Whole words, incrementing bursts, always ready for the responses.
    assign m_axi_awsize  = 3'b010;
    assign m_axi_arsize  = 3'b010;
    assign m_axi_awburst = 2'b01;
    assign m_axi_arburst = 2'b01;
    assign m_axi_wstrb   = 4'hF;
    assign m_axi_bready  = 1'b1;
    assign m_axi_rready  = 1'b1;

    assign cmd_ready = cmd_write ? !w_busy : !r_busy;
    assign take      = cmd_valid && cmd_ready;

    // The order of the ifs matters: a later nonblocking assignment wins.
    always_ff @(posedge aclk or negedge aresetn) begin
        if (!aresetn) begin
            w_busy        <= 1'b0;
            r_busy        <= 1'b0;
            w_left        <= '0;
            err           <= 1'b0;
            m_axi_awvalid <= 1'b0;
            m_axi_awid    <= '0;
            m_axi_awaddr  <= '0;
            m_axi_awlen   <= '0;
            m_axi_wvalid  <= 1'b0;
            m_axi_wlast   <= 1'b0;
            m_axi_wdata   <= '0;
            m_axi_arvalid <= 1'b0;
            m_axi_arid    <= '0;
            m_axi_araddr  <= '0;
            m_axi_arlen   <= '0;
        end else begin
            // Write: the address, then the beats after its handshake, then B.
            if (take && cmd_write) begin
                w_busy        <= 1'b1;
                m_axi_awvalid <= 1'b1;
                m_axi_awid    <= cmd_id;
                m_axi_awaddr  <= cmd_addr;
                m_axi_awlen   <= cmd_len;
                m_axi_wdata   <= cmd_data;
                w_left        <= cmd_len;
            end
            if (m_axi_awvalid && m_axi_awready) begin
                m_axi_awvalid <= 1'b0;
                m_axi_wvalid  <= 1'b1;
                m_axi_wlast   <= w_left == 8'd0;
            end
            if (m_axi_wvalid && m_axi_wready) begin
                if (m_axi_wlast) begin
                    m_axi_wvalid <= 1'b0;
                    m_axi_wlast  <= 1'b0;
                end else begin
                    m_axi_wdata <= m_axi_wdata + 32'd1;
                    w_left      <= w_left - 8'd1;
                    m_axi_wlast <= w_left == 8'd1;
                end
            end
            if (m_axi_bvalid && m_axi_bready) begin
                w_busy <= 1'b0;
                if (m_axi_bresp != 2'b00) begin
                    err <= 1'b1;
                end
            end

            // Read: the address, then the beats until RLAST.
            if (take && !cmd_write) begin
                r_busy        <= 1'b1;
                m_axi_arvalid <= 1'b1;
                m_axi_arid    <= cmd_id;
                m_axi_araddr  <= cmd_addr;
                m_axi_arlen   <= cmd_len;
            end
            if (m_axi_arvalid && m_axi_arready) begin
                m_axi_arvalid <= 1'b0;
            end
            if (m_axi_rvalid && m_axi_rready) begin
                if (m_axi_rresp != 2'b00) begin
                    err <= 1'b1;
                end
                if (m_axi_rlast) begin
                    r_busy <= 1'b0;
                end
            end
        end
    end

    /* verilator lint_off UNUSEDSIGNAL */   // the IDs and the data come back only to be seen
    logic [3:0]  unused_ids;
    logic [31:0] unused_rdata;
    /* verilator lint_on UNUSEDSIGNAL */
    assign unused_ids   = m_axi_bid ^ m_axi_rid;
    assign unused_rdata = m_axi_rdata;
endmodule

//==============================================================================
// Crossbar: one master, two slaves by address bit 14
//==============================================================================

module axi4_xbar (
    input  logic        aclk,
    input  logic        aresetn,
    input  logic [3:0]  s_axi_awid,
    input  logic [15:0] s_axi_awaddr,
    input  logic [7:0]  s_axi_awlen,
    input  logic [2:0]  s_axi_awsize,
    input  logic [1:0]  s_axi_awburst,
    input  logic        s_axi_awvalid,
    output logic        s_axi_awready,
    input  logic [31:0] s_axi_wdata,
    input  logic [3:0]  s_axi_wstrb,
    input  logic        s_axi_wlast,
    input  logic        s_axi_wvalid,
    output logic        s_axi_wready,
    output logic [3:0]  s_axi_bid,
    output logic [1:0]  s_axi_bresp,
    output logic        s_axi_bvalid,
    input  logic        s_axi_bready,
    input  logic [3:0]  s_axi_arid,
    input  logic [15:0] s_axi_araddr,
    input  logic [7:0]  s_axi_arlen,
    input  logic [2:0]  s_axi_arsize,
    input  logic [1:0]  s_axi_arburst,
    input  logic        s_axi_arvalid,
    output logic        s_axi_arready,
    output logic [3:0]  s_axi_rid,
    output logic [31:0] s_axi_rdata,
    output logic [1:0]  s_axi_rresp,
    output logic        s_axi_rlast,
    output logic        s_axi_rvalid,
    input  logic        s_axi_rready,
    output logic [3:0]  m0_axi_awid,
    output logic [15:0] m0_axi_awaddr,
    output logic [7:0]  m0_axi_awlen,
    output logic [2:0]  m0_axi_awsize,
    output logic [1:0]  m0_axi_awburst,
    output logic        m0_axi_awvalid,
    input  logic        m0_axi_awready,
    output logic [31:0] m0_axi_wdata,
    output logic [3:0]  m0_axi_wstrb,
    output logic        m0_axi_wlast,
    output logic        m0_axi_wvalid,
    input  logic        m0_axi_wready,
    input  logic [3:0]  m0_axi_bid,
    input  logic [1:0]  m0_axi_bresp,
    input  logic        m0_axi_bvalid,
    output logic        m0_axi_bready,
    output logic [3:0]  m0_axi_arid,
    output logic [15:0] m0_axi_araddr,
    output logic [7:0]  m0_axi_arlen,
    output logic [2:0]  m0_axi_arsize,
    output logic [1:0]  m0_axi_arburst,
    output logic        m0_axi_arvalid,
    input  logic        m0_axi_arready,
    input  logic [3:0]  m0_axi_rid,
    input  logic [31:0] m0_axi_rdata,
    input  logic [1:0]  m0_axi_rresp,
    input  logic        m0_axi_rlast,
    input  logic        m0_axi_rvalid,
    output logic        m0_axi_rready,
    output logic [3:0]  m1_axi_awid,
    output logic [15:0] m1_axi_awaddr,
    output logic [7:0]  m1_axi_awlen,
    output logic [2:0]  m1_axi_awsize,
    output logic [1:0]  m1_axi_awburst,
    output logic        m1_axi_awvalid,
    input  logic        m1_axi_awready,
    output logic [31:0] m1_axi_wdata,
    output logic [3:0]  m1_axi_wstrb,
    output logic        m1_axi_wlast,
    output logic        m1_axi_wvalid,
    input  logic        m1_axi_wready,
    input  logic [3:0]  m1_axi_bid,
    input  logic [1:0]  m1_axi_bresp,
    input  logic        m1_axi_bvalid,
    output logic        m1_axi_bready,
    output logic [3:0]  m1_axi_arid,
    output logic [15:0] m1_axi_araddr,
    output logic [7:0]  m1_axi_arlen,
    output logic [2:0]  m1_axi_arsize,
    output logic [1:0]  m1_axi_arburst,
    output logic        m1_axi_arvalid,
    input  logic        m1_axi_arready,
    input  logic [3:0]  m1_axi_rid,
    input  logic [31:0] m1_axi_rdata,
    input  logic [1:0]  m1_axi_rresp,
    input  logic        m1_axi_rlast,
    input  logic        m1_axi_rvalid,
    output logic        m1_axi_rready
);
    logic aw_regs;                              // this AW goes to the registers
    logic ar_regs;                              // this AR goes to the registers
    logic w_regs;                               // the write burst open is the registers'
    logic r_regs;                               // the read burst open is the registers'

    assign aw_regs = s_axi_awaddr[14];
    assign ar_regs = s_axi_araddr[14];

    // AW and AR: to the slave their address names.
    assign m0_axi_awid     = s_axi_awid;
    assign m1_axi_awid     = s_axi_awid;
    assign m0_axi_awaddr   = s_axi_awaddr;
    assign m1_axi_awaddr   = s_axi_awaddr;
    assign m0_axi_awlen    = s_axi_awlen;
    assign m1_axi_awlen    = s_axi_awlen;
    assign m0_axi_awsize   = s_axi_awsize;
    assign m1_axi_awsize   = s_axi_awsize;
    assign m0_axi_awburst  = s_axi_awburst;
    assign m1_axi_awburst  = s_axi_awburst;
    assign m0_axi_awvalid = s_axi_awvalid && !aw_regs;
    assign m1_axi_awvalid = s_axi_awvalid && aw_regs;
    assign s_axi_awready  = aw_regs ? m1_axi_awready : m0_axi_awready;
    assign m0_axi_arid     = s_axi_arid;
    assign m1_axi_arid     = s_axi_arid;
    assign m0_axi_araddr   = s_axi_araddr;
    assign m1_axi_araddr   = s_axi_araddr;
    assign m0_axi_arlen    = s_axi_arlen;
    assign m1_axi_arlen    = s_axi_arlen;
    assign m0_axi_arsize   = s_axi_arsize;
    assign m1_axi_arsize   = s_axi_arsize;
    assign m0_axi_arburst  = s_axi_arburst;
    assign m1_axi_arburst  = s_axi_arburst;
    assign m0_axi_arvalid = s_axi_arvalid && !ar_regs;
    assign m1_axi_arvalid = s_axi_arvalid && ar_regs;
    assign s_axi_arready  = ar_regs ? m1_axi_arready : m0_axi_arready;

    // W: to the slave of the write burst; B back from it.
    assign m0_axi_wdata    = s_axi_wdata;
    assign m1_axi_wdata    = s_axi_wdata;
    assign m0_axi_wstrb    = s_axi_wstrb;
    assign m1_axi_wstrb    = s_axi_wstrb;
    assign m0_axi_wlast    = s_axi_wlast;
    assign m1_axi_wlast    = s_axi_wlast;
    assign m0_axi_wvalid = s_axi_wvalid && !w_regs;
    assign m1_axi_wvalid = s_axi_wvalid && w_regs;
    assign s_axi_wready  = w_regs ? m1_axi_wready : m0_axi_wready;
    assign s_axi_bid     = w_regs ? m1_axi_bid : m0_axi_bid;
    assign s_axi_bresp   = w_regs ? m1_axi_bresp : m0_axi_bresp;
    assign s_axi_bvalid  = w_regs ? m1_axi_bvalid : m0_axi_bvalid;
    assign m0_axi_bready = s_axi_bready && !w_regs;
    assign m1_axi_bready = s_axi_bready && w_regs;

    // R: back from the slave of the read burst.
    assign s_axi_rid     = r_regs ? m1_axi_rid : m0_axi_rid;
    assign s_axi_rdata   = r_regs ? m1_axi_rdata : m0_axi_rdata;
    assign s_axi_rresp   = r_regs ? m1_axi_rresp : m0_axi_rresp;
    assign s_axi_rlast   = r_regs ? m1_axi_rlast : m0_axi_rlast;
    assign s_axi_rvalid  = r_regs ? m1_axi_rvalid : m0_axi_rvalid;
    assign m0_axi_rready = s_axi_rready && !r_regs;
    assign m1_axi_rready = s_axi_rready && r_regs;

    // The slave of a burst, taken at its address handshake.
    always_ff @(posedge aclk or negedge aresetn) begin
        if (!aresetn) begin
            w_regs <= 1'b0;
            r_regs <= 1'b0;
        end else begin
            if (s_axi_awvalid && s_axi_awready) begin
                w_regs <= aw_regs;
            end
            if (s_axi_arvalid && s_axi_arready) begin
                r_regs <= ar_regs;
            end
        end
    end
endmodule

//==============================================================================
// RAM: 256 words, single beats and bursts, a stall now and then
//==============================================================================

module axi4_ram (
    input  logic        aclk,
    input  logic        aresetn,
    input  logic [3:0]  s_axi_awid,
    input  logic [15:0] s_axi_awaddr,
    input  logic [7:0]  s_axi_awlen,
    input  logic [2:0]  s_axi_awsize,
    input  logic [1:0]  s_axi_awburst,
    input  logic        s_axi_awvalid,
    output logic        s_axi_awready,
    input  logic [31:0] s_axi_wdata,
    input  logic [3:0]  s_axi_wstrb,
    input  logic        s_axi_wlast,
    input  logic        s_axi_wvalid,
    output logic        s_axi_wready,
    output logic [3:0]  s_axi_bid,
    output logic [1:0]  s_axi_bresp,
    output logic        s_axi_bvalid,
    input  logic        s_axi_bready,
    input  logic [3:0]  s_axi_arid,
    input  logic [15:0] s_axi_araddr,
    input  logic [7:0]  s_axi_arlen,
    input  logic [2:0]  s_axi_arsize,
    input  logic [1:0]  s_axi_arburst,
    input  logic        s_axi_arvalid,
    output logic        s_axi_arready,
    output logic [3:0]  s_axi_rid,
    output logic [31:0] s_axi_rdata,
    output logic [1:0]  s_axi_rresp,
    output logic        s_axi_rlast,
    output logic        s_axi_rvalid,
    input  logic        s_axi_rready
);
    logic [31:0] mem [256];
    logic [7:0]  lfsr;                          // the stall pattern
    logic        w_on;                          // a write burst accepted, its beats coming
    logic [7:0]  w_idx;                         // the word of the next W beat
    logic        r_on;                          // a read burst accepted, until its last beat
    logic [1:0]  r_wait;                        // cycles before the first R beat
    logic [7:0]  r_idx;                         // the word of the next R beat
    logic [7:0]  r_left;                        // R beats after the next one
    logic        r_sent;                        // the last R beat is out

    // Every word starts as C0DE_0nnn, nnn its index.
    initial begin
        for (int i = 0; i < 256; i++) begin
            mem[i] = 32'hC0DE_0000 + i;
        end
    end

    // A burst at a time, AWREADY a cycle after AWVALID; a W beat waits when the LFSR's two low
    // bits are 0.
    assign s_axi_wready  = w_on && lfsr[1:0] != 2'b00;
    assign s_axi_arready = !r_on;
    assign s_axi_bresp   = 2'b00;
    assign s_axi_rresp   = 2'b00;

    // The order of the ifs matters: a later nonblocking assignment wins.
    always_ff @(posedge aclk or negedge aresetn) begin
        if (!aresetn) begin
            lfsr          <= 8'hA5;
            s_axi_awready <= 1'b0;
            w_on          <= 1'b0;
            w_idx        <= '0;
            r_on         <= 1'b0;
            r_wait       <= '0;
            r_idx        <= '0;
            r_left       <= '0;
            r_sent       <= 1'b0;
            s_axi_bvalid <= 1'b0;
            s_axi_bid    <= '0;
            s_axi_rvalid <= 1'b0;
            s_axi_rid    <= '0;
            s_axi_rdata  <= '0;
            s_axi_rlast  <= 1'b0;
        end else begin
            lfsr <= {lfsr[6:0], lfsr[7] ^ lfsr[5] ^ lfsr[4] ^ lfsr[3]};

            // Write: the address a cycle late, the beats into the words, B after the last.
            s_axi_awready <= s_axi_awvalid && !s_axi_awready && !w_on && !s_axi_bvalid;
            if (s_axi_awvalid && s_axi_awready) begin
                w_on      <= 1'b1;
                w_idx     <= s_axi_awaddr[9:2];
                s_axi_bid <= s_axi_awid;
            end
            if (s_axi_wvalid && s_axi_wready) begin
                mem[w_idx] <= s_axi_wdata;
                w_idx      <= w_idx + 8'd1;
                if (s_axi_wlast) begin
                    w_on         <= 1'b0;
                    s_axi_bvalid <= 1'b1;
                end
            end
            if (s_axi_bvalid && s_axi_bready) begin
                s_axi_bvalid <= 1'b0;
            end

            // Read: two cycles after AR, then a beat a cycle unless the LFSR stalls it.
            if (s_axi_arvalid && s_axi_arready) begin
                r_on      <= 1'b1;
                r_wait    <= 2'd2;
                r_idx     <= s_axi_araddr[9:2];
                r_left    <= s_axi_arlen;
                r_sent    <= 1'b0;
                s_axi_rid <= s_axi_arid;
            end
            if (r_on && r_wait != 2'd0) begin
                r_wait <= r_wait - 2'd1;
            end
            if (s_axi_rvalid && s_axi_rready) begin
                s_axi_rvalid <= 1'b0;
                s_axi_rlast  <= 1'b0;
                if (s_axi_rlast) begin
                    r_on <= 1'b0;
                end
            end
            if (r_on && r_wait == 2'd0 && !r_sent && (!s_axi_rvalid || s_axi_rready)
                && lfsr[2:0] != 3'b000) begin
                s_axi_rvalid <= 1'b1;
                s_axi_rdata  <= mem[r_idx];
                s_axi_rlast  <= r_left == 8'd0;
                r_idx        <= r_idx + 8'd1;
                r_left       <= r_left - 8'd1;
                r_sent       <= r_left == 8'd0;
            end
        end
    end

    /* verilator lint_off UNUSEDSIGNAL */   // the words of 256 decoded, INCR whole words assumed
    logic [15:0] unused_addr;
    logic [21:0] unused_fmt;
    /* verilator lint_on UNUSEDSIGNAL */
    assign unused_addr = {s_axi_awaddr[15:10], s_axi_awaddr[1:0], s_axi_araddr[15:10],
                          s_axi_araddr[1:0]};
    assign unused_fmt  = {s_axi_awsize, s_axi_awburst, s_axi_awlen, s_axi_arsize, s_axi_arburst,
                          s_axi_wstrb};
endmodule

//==============================================================================
// Registers: CTRL, STATUS, IRQ, ID; single beats
//==============================================================================

module axi4_regs (
    input  logic        aclk,
    input  logic        aresetn,
    output logic        irq,                    // IRQ[0]
    input  logic [3:0]  s_axi_awid,
    input  logic [15:0] s_axi_awaddr,
    input  logic [7:0]  s_axi_awlen,
    input  logic [2:0]  s_axi_awsize,
    input  logic [1:0]  s_axi_awburst,
    input  logic        s_axi_awvalid,
    output logic        s_axi_awready,
    input  logic [31:0] s_axi_wdata,
    input  logic [3:0]  s_axi_wstrb,
    input  logic        s_axi_wlast,
    input  logic        s_axi_wvalid,
    output logic        s_axi_wready,
    output logic [3:0]  s_axi_bid,
    output logic [1:0]  s_axi_bresp,
    output logic        s_axi_bvalid,
    input  logic        s_axi_bready,
    input  logic [3:0]  s_axi_arid,
    input  logic [15:0] s_axi_araddr,
    input  logic [7:0]  s_axi_arlen,
    input  logic [2:0]  s_axi_arsize,
    input  logic [1:0]  s_axi_arburst,
    input  logic        s_axi_arvalid,
    output logic        s_axi_arready,
    output logic [3:0]  s_axi_rid,
    output logic [31:0] s_axi_rdata,
    output logic [1:0]  s_axi_rresp,
    output logic        s_axi_rlast,
    output logic        s_axi_rvalid,
    input  logic        s_axi_rready
);
    localparam logic [31:0] ID    = 32'hA4A4_0001;    // the block's ID register
    localparam logic [1:0] OKAY   = 2'b00;
    localparam logic [1:0] SLVERR = 2'b10;

    logic [31:0] ctrl;                          // 0x00, read-write
    logic        w_on;                          // the address taken, the beat coming
    logic [3:0]  w_off;                         // its offset, 0x0 ... 0xC
    logic        w_bad;                         // its address is outside the four
    logic [31:0] rd;                            // the register an AR reads
    logic        rd_bad;                        // an AR outside the four

    // One write and one read at a time; AWREADY when nothing is open.
    assign s_axi_awready = !w_on && !s_axi_bvalid;
    assign s_axi_wready  = w_on;
    assign s_axi_arready = !s_axi_rvalid;

    // The read mux: STATUS is {irq, CTRL[0]}.
    always_comb begin
        rd     = '0;
        rd_bad = s_axi_araddr[13:4] != '0;
        case (s_axi_araddr[3:2])
            2'd0: rd = ctrl;
            2'd1: rd = {30'd0, irq, ctrl[0]};
            2'd2: rd = {31'd0, irq};
            2'd3: rd = ID;
            default: rd = '0;
        endcase
    end

    always_ff @(posedge aclk or negedge aresetn) begin
        if (!aresetn) begin
            ctrl         <= '0;
            irq          <= 1'b0;
            w_on         <= 1'b0;
            w_off        <= '0;
            w_bad        <= 1'b0;
            s_axi_bvalid <= 1'b0;
            s_axi_bid    <= '0;
            s_axi_bresp  <= OKAY;
            s_axi_rvalid <= 1'b0;
            s_axi_rid    <= '0;
            s_axi_rdata  <= '0;
            s_axi_rresp  <= OKAY;
            s_axi_rlast  <= 1'b0;
        end else begin
            // Write: the address, then the beat; SLVERR for STATUS, ID and outside.
            if (s_axi_awvalid && s_axi_awready) begin
                w_on      <= 1'b1;
                w_off     <= s_axi_awaddr[3:0];
                w_bad     <= s_axi_awaddr[13:4] != '0;
                s_axi_bid <= s_axi_awid;
            end
            if (s_axi_wvalid && s_axi_wready) begin
                w_on         <= 1'b0;
                s_axi_bvalid <= 1'b1;
                s_axi_bresp  <= OKAY;
                if (w_bad || w_off == 4'h4 || w_off == 4'hC) begin
                    s_axi_bresp <= SLVERR;
                end else if (w_off == 4'h0) begin
                    ctrl <= s_axi_wdata;
                end else if (w_off == 4'h8) begin
                    irq <= s_axi_wdata[0];
                end
            end
            if (s_axi_bvalid && s_axi_bready) begin
                s_axi_bvalid <= 1'b0;
            end

            // Read: the register the cycle after AR, one beat.
            if (s_axi_rvalid && s_axi_rready) begin
                s_axi_rvalid <= 1'b0;
                s_axi_rlast  <= 1'b0;
            end
            if (s_axi_arvalid && s_axi_arready) begin
                s_axi_rvalid <= 1'b1;
                s_axi_rlast  <= 1'b1;
                s_axi_rid    <= s_axi_arid;
                s_axi_rdata  <= rd_bad ? 32'd0 : rd;
                s_axi_rresp  <= rd_bad ? SLVERR : OKAY;
            end
        end
    end

    /* verilator lint_off UNUSEDSIGNAL */   // single whole-word beats assumed
    logic [36:0] unused_fmt;
    /* verilator lint_on UNUSEDSIGNAL */
    assign unused_fmt = {s_axi_awaddr[15:14], s_axi_araddr[15:14], s_axi_araddr[1:0], s_axi_awlen,
                         s_axi_awsize, s_axi_awburst, s_axi_wstrb, s_axi_wlast, s_axi_arlen,
                         s_axi_arsize, s_axi_arburst};
endmodule

//==============================================================================
// The system: master, crossbar, RAM, registers
//==============================================================================

module axi4_soc (
    input  logic        aclk,
    input  logic        aresetn,
    input  logic        cmd_valid,
    output logic        cmd_ready,
    input  logic        cmd_write,
    input  logic [15:0] cmd_addr,
    input  logic [7:0]  cmd_len,
    input  logic [3:0]  cmd_id,
    input  logic [31:0] cmd_data,
    output logic        err,
    output logic        irq
);
    // master - crossbar
    logic [3:0]  cpu_awid;
    logic [15:0] cpu_awaddr;
    logic [7:0]  cpu_awlen;
    logic [2:0]  cpu_awsize;
    logic [1:0]  cpu_awburst;
    logic        cpu_awvalid;
    logic        cpu_awready;
    logic [31:0] cpu_wdata;
    logic [3:0]  cpu_wstrb;
    logic        cpu_wlast;
    logic        cpu_wvalid;
    logic        cpu_wready;
    logic [3:0]  cpu_bid;
    logic [1:0]  cpu_bresp;
    logic        cpu_bvalid;
    logic        cpu_bready;
    logic [3:0]  cpu_arid;
    logic [15:0] cpu_araddr;
    logic [7:0]  cpu_arlen;
    logic [2:0]  cpu_arsize;
    logic [1:0]  cpu_arburst;
    logic        cpu_arvalid;
    logic        cpu_arready;
    logic [3:0]  cpu_rid;
    logic [31:0] cpu_rdata;
    logic [1:0]  cpu_rresp;
    logic        cpu_rlast;
    logic        cpu_rvalid;
    logic        cpu_rready;
    // crossbar - RAM
    logic [3:0]  ram_awid;
    logic [15:0] ram_awaddr;
    logic [7:0]  ram_awlen;
    logic [2:0]  ram_awsize;
    logic [1:0]  ram_awburst;
    logic        ram_awvalid;
    logic        ram_awready;
    logic [31:0] ram_wdata;
    logic [3:0]  ram_wstrb;
    logic        ram_wlast;
    logic        ram_wvalid;
    logic        ram_wready;
    logic [3:0]  ram_bid;
    logic [1:0]  ram_bresp;
    logic        ram_bvalid;
    logic        ram_bready;
    logic [3:0]  ram_arid;
    logic [15:0] ram_araddr;
    logic [7:0]  ram_arlen;
    logic [2:0]  ram_arsize;
    logic [1:0]  ram_arburst;
    logic        ram_arvalid;
    logic        ram_arready;
    logic [3:0]  ram_rid;
    logic [31:0] ram_rdata;
    logic [1:0]  ram_rresp;
    logic        ram_rlast;
    logic        ram_rvalid;
    logic        ram_rready;
    // crossbar - registers
    logic [3:0]  reg_awid;
    logic [15:0] reg_awaddr;
    logic [7:0]  reg_awlen;
    logic [2:0]  reg_awsize;
    logic [1:0]  reg_awburst;
    logic        reg_awvalid;
    logic        reg_awready;
    logic [31:0] reg_wdata;
    logic [3:0]  reg_wstrb;
    logic        reg_wlast;
    logic        reg_wvalid;
    logic        reg_wready;
    logic [3:0]  reg_bid;
    logic [1:0]  reg_bresp;
    logic        reg_bvalid;
    logic        reg_bready;
    logic [3:0]  reg_arid;
    logic [15:0] reg_araddr;
    logic [7:0]  reg_arlen;
    logic [2:0]  reg_arsize;
    logic [1:0]  reg_arburst;
    logic        reg_arvalid;
    logic        reg_arready;
    logic [3:0]  reg_rid;
    logic [31:0] reg_rdata;
    logic [1:0]  reg_rresp;
    logic        reg_rlast;
    logic        reg_rvalid;
    logic        reg_rready;

    axi4_master u_cpu (
        .aclk,
        .aresetn,
        .cmd_valid,
        .cmd_ready,
        .cmd_write,
        .cmd_addr,
        .cmd_len,
        .cmd_id,
        .cmd_data,
        .err,
        .m_axi_awid    (cpu_awid),
        .m_axi_awaddr  (cpu_awaddr),
        .m_axi_awlen   (cpu_awlen),
        .m_axi_awsize  (cpu_awsize),
        .m_axi_awburst (cpu_awburst),
        .m_axi_awvalid (cpu_awvalid),
        .m_axi_awready (cpu_awready),
        .m_axi_wdata   (cpu_wdata),
        .m_axi_wstrb   (cpu_wstrb),
        .m_axi_wlast   (cpu_wlast),
        .m_axi_wvalid  (cpu_wvalid),
        .m_axi_wready  (cpu_wready),
        .m_axi_bid     (cpu_bid),
        .m_axi_bresp   (cpu_bresp),
        .m_axi_bvalid  (cpu_bvalid),
        .m_axi_bready  (cpu_bready),
        .m_axi_arid    (cpu_arid),
        .m_axi_araddr  (cpu_araddr),
        .m_axi_arlen   (cpu_arlen),
        .m_axi_arsize  (cpu_arsize),
        .m_axi_arburst (cpu_arburst),
        .m_axi_arvalid (cpu_arvalid),
        .m_axi_arready (cpu_arready),
        .m_axi_rid     (cpu_rid),
        .m_axi_rdata   (cpu_rdata),
        .m_axi_rresp   (cpu_rresp),
        .m_axi_rlast   (cpu_rlast),
        .m_axi_rvalid  (cpu_rvalid),
        .m_axi_rready  (cpu_rready)
    );

    axi4_xbar u_xbar (
        .aclk,
        .aresetn,
        .s_axi_awid    (cpu_awid),
        .s_axi_awaddr  (cpu_awaddr),
        .s_axi_awlen   (cpu_awlen),
        .s_axi_awsize  (cpu_awsize),
        .s_axi_awburst (cpu_awburst),
        .s_axi_awvalid (cpu_awvalid),
        .s_axi_awready (cpu_awready),
        .s_axi_wdata   (cpu_wdata),
        .s_axi_wstrb   (cpu_wstrb),
        .s_axi_wlast   (cpu_wlast),
        .s_axi_wvalid  (cpu_wvalid),
        .s_axi_wready  (cpu_wready),
        .s_axi_bid     (cpu_bid),
        .s_axi_bresp   (cpu_bresp),
        .s_axi_bvalid  (cpu_bvalid),
        .s_axi_bready  (cpu_bready),
        .s_axi_arid    (cpu_arid),
        .s_axi_araddr  (cpu_araddr),
        .s_axi_arlen   (cpu_arlen),
        .s_axi_arsize  (cpu_arsize),
        .s_axi_arburst (cpu_arburst),
        .s_axi_arvalid (cpu_arvalid),
        .s_axi_arready (cpu_arready),
        .s_axi_rid     (cpu_rid),
        .s_axi_rdata   (cpu_rdata),
        .s_axi_rresp   (cpu_rresp),
        .s_axi_rlast   (cpu_rlast),
        .s_axi_rvalid  (cpu_rvalid),
        .s_axi_rready  (cpu_rready),
        .m0_axi_awid    (ram_awid),
        .m0_axi_awaddr  (ram_awaddr),
        .m0_axi_awlen   (ram_awlen),
        .m0_axi_awsize  (ram_awsize),
        .m0_axi_awburst (ram_awburst),
        .m0_axi_awvalid (ram_awvalid),
        .m0_axi_awready (ram_awready),
        .m0_axi_wdata   (ram_wdata),
        .m0_axi_wstrb   (ram_wstrb),
        .m0_axi_wlast   (ram_wlast),
        .m0_axi_wvalid  (ram_wvalid),
        .m0_axi_wready  (ram_wready),
        .m0_axi_bid     (ram_bid),
        .m0_axi_bresp   (ram_bresp),
        .m0_axi_bvalid  (ram_bvalid),
        .m0_axi_bready  (ram_bready),
        .m0_axi_arid    (ram_arid),
        .m0_axi_araddr  (ram_araddr),
        .m0_axi_arlen   (ram_arlen),
        .m0_axi_arsize  (ram_arsize),
        .m0_axi_arburst (ram_arburst),
        .m0_axi_arvalid (ram_arvalid),
        .m0_axi_arready (ram_arready),
        .m0_axi_rid     (ram_rid),
        .m0_axi_rdata   (ram_rdata),
        .m0_axi_rresp   (ram_rresp),
        .m0_axi_rlast   (ram_rlast),
        .m0_axi_rvalid  (ram_rvalid),
        .m0_axi_rready  (ram_rready),
        .m1_axi_awid    (reg_awid),
        .m1_axi_awaddr  (reg_awaddr),
        .m1_axi_awlen   (reg_awlen),
        .m1_axi_awsize  (reg_awsize),
        .m1_axi_awburst (reg_awburst),
        .m1_axi_awvalid (reg_awvalid),
        .m1_axi_awready (reg_awready),
        .m1_axi_wdata   (reg_wdata),
        .m1_axi_wstrb   (reg_wstrb),
        .m1_axi_wlast   (reg_wlast),
        .m1_axi_wvalid  (reg_wvalid),
        .m1_axi_wready  (reg_wready),
        .m1_axi_bid     (reg_bid),
        .m1_axi_bresp   (reg_bresp),
        .m1_axi_bvalid  (reg_bvalid),
        .m1_axi_bready  (reg_bready),
        .m1_axi_arid    (reg_arid),
        .m1_axi_araddr  (reg_araddr),
        .m1_axi_arlen   (reg_arlen),
        .m1_axi_arsize  (reg_arsize),
        .m1_axi_arburst (reg_arburst),
        .m1_axi_arvalid (reg_arvalid),
        .m1_axi_arready (reg_arready),
        .m1_axi_rid     (reg_rid),
        .m1_axi_rdata   (reg_rdata),
        .m1_axi_rresp   (reg_rresp),
        .m1_axi_rlast   (reg_rlast),
        .m1_axi_rvalid  (reg_rvalid),
        .m1_axi_rready  (reg_rready)
    );

    axi4_ram u_ram (
        .aclk,
        .aresetn,
        .s_axi_awid    (ram_awid),
        .s_axi_awaddr  (ram_awaddr),
        .s_axi_awlen   (ram_awlen),
        .s_axi_awsize  (ram_awsize),
        .s_axi_awburst (ram_awburst),
        .s_axi_awvalid (ram_awvalid),
        .s_axi_awready (ram_awready),
        .s_axi_wdata   (ram_wdata),
        .s_axi_wstrb   (ram_wstrb),
        .s_axi_wlast   (ram_wlast),
        .s_axi_wvalid  (ram_wvalid),
        .s_axi_wready  (ram_wready),
        .s_axi_bid     (ram_bid),
        .s_axi_bresp   (ram_bresp),
        .s_axi_bvalid  (ram_bvalid),
        .s_axi_bready  (ram_bready),
        .s_axi_arid    (ram_arid),
        .s_axi_araddr  (ram_araddr),
        .s_axi_arlen   (ram_arlen),
        .s_axi_arsize  (ram_arsize),
        .s_axi_arburst (ram_arburst),
        .s_axi_arvalid (ram_arvalid),
        .s_axi_arready (ram_arready),
        .s_axi_rid     (ram_rid),
        .s_axi_rdata   (ram_rdata),
        .s_axi_rresp   (ram_rresp),
        .s_axi_rlast   (ram_rlast),
        .s_axi_rvalid  (ram_rvalid),
        .s_axi_rready  (ram_rready)
    );

    axi4_regs u_regs (
        .aclk,
        .aresetn,
        .irq,
        .s_axi_awid    (reg_awid),
        .s_axi_awaddr  (reg_awaddr),
        .s_axi_awlen   (reg_awlen),
        .s_axi_awsize  (reg_awsize),
        .s_axi_awburst (reg_awburst),
        .s_axi_awvalid (reg_awvalid),
        .s_axi_awready (reg_awready),
        .s_axi_wdata   (reg_wdata),
        .s_axi_wstrb   (reg_wstrb),
        .s_axi_wlast   (reg_wlast),
        .s_axi_wvalid  (reg_wvalid),
        .s_axi_wready  (reg_wready),
        .s_axi_bid     (reg_bid),
        .s_axi_bresp   (reg_bresp),
        .s_axi_bvalid  (reg_bvalid),
        .s_axi_bready  (reg_bready),
        .s_axi_arid    (reg_arid),
        .s_axi_araddr  (reg_araddr),
        .s_axi_arlen   (reg_arlen),
        .s_axi_arsize  (reg_arsize),
        .s_axi_arburst (reg_arburst),
        .s_axi_arvalid (reg_arvalid),
        .s_axi_arready (reg_arready),
        .s_axi_rid     (reg_rid),
        .s_axi_rdata   (reg_rdata),
        .s_axi_rresp   (reg_rresp),
        .s_axi_rlast   (reg_rlast),
        .s_axi_rvalid  (reg_rvalid),
        .s_axi_rready  (reg_rready)
    );
endmodule

//==============================================================================
// Testbench
//==============================================================================

module axi4_tb;
    logic        aclk;                          // starts at 0, toggled below
    logic        aresetn   = 1'b0;
    logic        cmd_valid = 1'b0;
    logic        cmd_write = 1'b0;
    logic [15:0] cmd_addr  = '0;
    logic [7:0]  cmd_len   = '0;
    logic [3:0]  cmd_id    = '0;
    logic [31:0] cmd_data  = '0;
    logic        cmd_ready;
    /* verilator lint_off UNUSEDSIGNAL */   // outputs that exist only to be dumped
    logic        err;
    logic        irq;
    /* verilator lint_on UNUSEDSIGNAL */

    // +dump=FILE; the format (VCD / FST) is chosen when Verilator builds.
    string dump = "axi4.vcd";

    axi4_soc u_soc (.*);

    initial aclk = 1'b0;
    always #5 aclk = ~aclk;                     // 100 MHz

    // One burst handed to the master: held from a falling edge until the rising
    // edge where cmd_ready takes it (cmd_ready only changes on a rising edge).
    task automatic burst(input logic wr, input logic [15:0] addr, input logic [7:0] len,
                         input logic [3:0] id, input logic [31:0] data);
        @(negedge aclk);
        cmd_valid = 1'b1;
        cmd_write = wr;
        cmd_addr  = addr;
        cmd_len   = len;
        cmd_id    = id;
        cmd_data  = data;
        #1;
        while (!cmd_ready) begin
            @(negedge aclk);
            #1;
        end
        @(posedge aclk);
        #1 cmd_valid = 1'b0;
    endtask

    initial begin
        void'($value$plusargs("dump=%s", dump));
        if ($test$plusargs("trace")) begin
            $dumpfile(dump);
            $dumpvars(0, axi4_tb);
        end

        // Reset, released between two clock edges, then two idle cycles.
        #22 aresetn = 1'b1;
        repeat (2) @(posedge aclk);

        // Start: a burst of 4 into the RAM with a burst of 8 read at once, a
        // single word written and read back, the registers: CTRL written, ID read.
        burst(1'b1, 16'h0100, 8'd3, 4'd1, 32'hA000_0000);
        burst(1'b0, 16'h0080, 8'd7, 4'd2, 32'd0);
        burst(1'b1, 16'h0010, 8'd0, 4'd3, 32'h5A5A_0001);
        burst(1'b1, 16'h4000, 8'd0, 4'd4, 32'h0000_0001);
        burst(1'b0, 16'h0010, 8'd0, 4'd5, 32'd0);
        burst(1'b0, 16'h400C, 8'd0, 4'd6, 32'd0);
        repeat (300) @(posedge aclk);

        // A burst of 8 into the RAM, a write to the read-only ID (SLVERR), the
        // burst read back, a burst of 2 written and read.
        burst(1'b1, 16'h0200, 8'd7, 4'd7, 32'hB000_0000);
        burst(1'b1, 16'h400C, 8'd0, 4'd8, 32'hFFFF_FFFF);
        burst(1'b0, 16'h0200, 8'd7, 4'd9, 32'd0);
        burst(1'b1, 16'h0300, 8'd1, 4'd10, 32'hD000_0000);
        burst(1'b0, 16'h0300, 8'd1, 4'd11, 32'd0);
        repeat (200) @(posedge aclk);

        // The interrupt: IRQ set, STATUS read, a read outside the four
        // registers (SLVERR), IRQ cleared; a single word of the RAM between.
        burst(1'b1, 16'h4008, 8'd0, 4'd12, 32'h0000_0001);
        burst(1'b0, 16'h4004, 8'd0, 4'd13, 32'd0);
        burst(1'b0, 16'h0100, 8'd0, 4'd14, 32'd0);
        burst(1'b0, 16'h4040, 8'd0, 4'd15, 32'd0);
        burst(1'b1, 16'h4008, 8'd0, 4'd0, 32'h0000_0000);
        repeat (12) @(posedge aclk);

        $finish;
    end
endmodule
