/*
 * Medal's recording overlay (input and camera), as a gpu-screen-recorder plugin.
 *
 * Medal's recorder draws the keyboard/mouse/DualSense artwork into $MEDALTV_OVERLAY_DIR/frame, and captures the
 * selected V4L2 camera with ffmpeg into $MEDALTV_OVERLAY_DIR/camera as RGBA frames. This plugin places each picture
 * in its chosen corner at the chosen percentage of the video height and composites them before encoding. The camera
 * is drawn first, so the input overlay stays on top if they share a corner.
 *
 * It doesn't link against GL or gsr's headers: the plugin ABI is defined below and GL functions are loaded with
 * dlopen/dlsym, so it builds with just a C compiler and works with gpu-screen-recorder's EGL/GLES and GLX contexts.
 *
 * Build: cc -shared -fPIC -O2 overlay-plugin.c -o overlay-plugin.so -ldl
 */

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stddef.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/stat.h>
#include <limits.h>

#ifndef PATH_MAX
#define PATH_MAX 4096
#endif

/* --- gsr plugin ABI (plugin.h, interface 0.1) --- */
#define GSR_PLUGIN_INTERFACE_MAJOR_VERSION 0
#define GSR_PLUGIN_INTERFACE_MINOR_VERSION 1

typedef enum {
    GSR_PLUGIN_GRAPHICS_API_EGL_ES,
    GSR_PLUGIN_GRAPHICS_API_GLX,
} gsr_plugin_graphics_api;

typedef enum {
    GSR_PLUGIN_COLOR_DEPTH_8_BITS,
    GSR_PLUGIN_COLOR_DEPTH_10_BITS,
} gsr_plugin_color_depth;

typedef struct {
    unsigned int width;
    unsigned int height;
} gsr_plugin_draw_params;

typedef struct {
    unsigned int width;
    unsigned int height;
    unsigned int fps;
    gsr_plugin_color_depth color_depth;
    gsr_plugin_graphics_api graphics_api;
} gsr_plugin_init_params;

typedef struct {
    const char *name;
    unsigned int version;
    void *userdata;
    void (*draw)(const gsr_plugin_draw_params *params, void *userdata);
    bool (*is_damaged)(void *userdata);
    void (*clear_damage)(void *userdata);
} gsr_plugin_init_return;

/* --- minimal GL types/constants --- */
typedef unsigned int GLuint;
typedef int GLint;
typedef unsigned int GLenum;
typedef float GLfloat;
typedef int GLsizei;
typedef char GLchar;
typedef unsigned char GLboolean;
typedef ptrdiff_t GLsizeiptr;
typedef ptrdiff_t GLintptr;

#define GL_FALSE 0
#define GL_TRUE 1
#define GL_VERTEX_SHADER 0x8B31
#define GL_FRAGMENT_SHADER 0x8B30
#define GL_COMPILE_STATUS 0x8B81
#define GL_LINK_STATUS 0x8B82
#define GL_INFO_LOG_LENGTH 0x8B84
#define GL_ARRAY_BUFFER 0x8892
#define GL_DYNAMIC_DRAW 0x88E8
#define GL_FLOAT 0x1406
#define GL_TRIANGLE_STRIP 0x0005
#define GL_TEXTURE_2D 0x0DE1
#define GL_RGBA 0x1908
#define GL_RGBA8 0x8058
#define GL_UNSIGNED_BYTE 0x1401
#define GL_TEXTURE_MIN_FILTER 0x2801
#define GL_TEXTURE_MAG_FILTER 0x2800
#define GL_LINEAR 0x2601
#define GL_TEXTURE_WRAP_S 0x2802
#define GL_TEXTURE_WRAP_T 0x2803
#define GL_CLAMP_TO_EDGE 0x812F
#define GL_BLEND 0x0BE2
#define GL_SRC_ALPHA 0x0302
#define GL_ONE_MINUS_SRC_ALPHA 0x0303
#define GL_TEXTURE0 0x84C0
#define GL_DEPTH_TEST 0x0B71
#define GL_UNPACK_ALIGNMENT 0x0CF5

/* frame file header written by overlay.js (32 bytes, little endian/native) */
typedef struct {
    char magic[4];          /* "MLOV" */
    uint32_t version;       /* 1 */
    uint32_t generation;
    uint32_t width;
    uint32_t height;
    uint32_t corner;        /* 0 TL, 1 TR, 2 BL, 3 BR */
    uint32_t height_percent;/* 15, 25 or 35 */
    uint32_t enabled;
} OverlayFrameHeader;

typedef struct {
    void *lib_gl, *lib_gles, *lib_egl;
    GLuint (*CreateShader)(GLenum);
    void (*ShaderSource)(GLuint, GLsizei, const GLchar *const *, const GLint *);
    void (*CompileShader)(GLuint);
    void (*GetShaderiv)(GLuint, GLenum, GLint *);
    void (*GetShaderInfoLog)(GLuint, GLsizei, GLsizei *, GLchar *);
    void (*DeleteShader)(GLuint);
    GLuint (*CreateProgram)(void);
    void (*AttachShader)(GLuint, GLuint);
    void (*BindAttribLocation)(GLuint, GLuint, const GLchar *);
    void (*LinkProgram)(GLuint);
    void (*GetProgramiv)(GLuint, GLenum, GLint *);
    void (*GetProgramInfoLog)(GLuint, GLsizei, GLsizei *, GLchar *);
    void (*DeleteProgram)(GLuint);
    void (*UseProgram)(GLuint);
    GLint (*GetUniformLocation)(GLuint, const GLchar *);
    void (*Uniform1i)(GLint, GLint);
    void (*GenVertexArrays)(GLsizei, GLuint *);
    void (*DeleteVertexArrays)(GLsizei, const GLuint *);
    void (*BindVertexArray)(GLuint);
    void (*GenBuffers)(GLsizei, GLuint *);
    void (*DeleteBuffers)(GLsizei, const GLuint *);
    void (*BindBuffer)(GLenum, GLuint);
    void (*BufferData)(GLenum, GLsizeiptr, const void *, GLenum);
    void (*BufferSubData)(GLenum, GLintptr, GLsizeiptr, const void *);
    void (*EnableVertexAttribArray)(GLuint);
    void (*VertexAttribPointer)(GLuint, GLint, GLenum, GLboolean, GLsizei, const void *);
    void (*DrawArrays)(GLenum, GLint, GLsizei);
    void (*GenTextures)(GLsizei, GLuint *);
    void (*BindTexture)(GLenum, GLuint);
    void (*ActiveTexture)(GLenum);
    void (*TexParameteri)(GLenum, GLenum, GLint);
    void (*TexImage2D)(GLenum, GLint, GLint, GLsizei, GLsizei, GLint, GLenum, GLenum, const void *);
    void (*TexSubImage2D)(GLenum, GLint, GLint, GLint, GLsizei, GLsizei, GLenum, GLenum, const void *);
    void (*DeleteTextures)(GLsizei, const GLuint *);
    void (*Enable)(GLenum);
    void (*Disable)(GLenum);
    void (*BlendFunc)(GLenum, GLenum);
    void (*PixelStorei)(GLenum, GLint);
} Gl;

typedef struct {
    char path[PATH_MAX];
    bool active;
    bool tex_loaded;
    bool stat_valid;
    unsigned int tex_w, tex_h;
    uint32_t tex_gen;
    uint32_t corner;
    uint32_t height_percent;
    GLuint texture;
    struct stat last_stat;
} OverlayLayer;

typedef struct {
    bool ok;
    GLuint program, vbo, vao;
    GLint uniform_tex;
    Gl gl;
    OverlayLayer input;
    OverlayLayer camera;
} OverlayPlugin;

static void *sym_in(Gl *g, const char *name) {
    void *p = NULL;
    if (g->lib_gles) p = dlsym(g->lib_gles, name);
    if (!p && g->lib_gl) p = dlsym(g->lib_gl, name);
    if (!p && g->lib_egl) p = dlsym(g->lib_egl, name);
    if (!p) p = dlsym(RTLD_DEFAULT, name);
    return p;
}

#define LOAD_REQ(g, field, name) do { \
    *(void **)(&(g)->field) = sym_in((g), name); \
    if (!(g)->field) { failed = name; goto fail; } \
} while (0)
#define LOAD_OPT(g, field, name) do { \
    *(void **)(&(g)->field) = sym_in((g), name); \
} while (0)

static bool load_gl(Gl *g, const char **failed_name) {
    memset(g, 0, sizeof(*g));
    g->lib_gl = dlopen("libGL.so.1", RTLD_LAZY);
    g->lib_gles = dlopen("libGLESv2.so.2", RTLD_LAZY);
    g->lib_egl = dlopen("libEGL.so.1", RTLD_LAZY);
    if (!g->lib_gl && !g->lib_gles) { *failed_name = "libGL.so.1/libGLESv2.so.2"; return false; }
    const char *failed = NULL;
    LOAD_REQ(g, CreateShader, "glCreateShader");
    LOAD_REQ(g, ShaderSource, "glShaderSource");
    LOAD_REQ(g, CompileShader, "glCompileShader");
    LOAD_REQ(g, GetShaderiv, "glGetShaderiv");
    LOAD_REQ(g, GetShaderInfoLog, "glGetShaderInfoLog");
    LOAD_REQ(g, DeleteShader, "glDeleteShader");
    LOAD_REQ(g, CreateProgram, "glCreateProgram");
    LOAD_REQ(g, AttachShader, "glAttachShader");
    LOAD_REQ(g, BindAttribLocation, "glBindAttribLocation");
    LOAD_REQ(g, LinkProgram, "glLinkProgram");
    LOAD_REQ(g, GetProgramiv, "glGetProgramiv");
    LOAD_REQ(g, GetProgramInfoLog, "glGetProgramInfoLog");
    LOAD_REQ(g, DeleteProgram, "glDeleteProgram");
    LOAD_REQ(g, UseProgram, "glUseProgram");
    LOAD_REQ(g, GetUniformLocation, "glGetUniformLocation");
    LOAD_REQ(g, Uniform1i, "glUniform1i");
    LOAD_REQ(g, GenVertexArrays, "glGenVertexArrays");
    LOAD_REQ(g, BindVertexArray, "glBindVertexArray");
    LOAD_REQ(g, GenBuffers, "glGenBuffers");
    LOAD_REQ(g, BindBuffer, "glBindBuffer");
    LOAD_REQ(g, BufferData, "glBufferData");
    LOAD_REQ(g, BufferSubData, "glBufferSubData");
    LOAD_REQ(g, EnableVertexAttribArray, "glEnableVertexAttribArray");
    LOAD_REQ(g, VertexAttribPointer, "glVertexAttribPointer");
    LOAD_REQ(g, DrawArrays, "glDrawArrays");
    LOAD_REQ(g, GenTextures, "glGenTextures");
    LOAD_REQ(g, BindTexture, "glBindTexture");
    LOAD_REQ(g, ActiveTexture, "glActiveTexture");
    LOAD_REQ(g, TexParameteri, "glTexParameteri");
    LOAD_REQ(g, TexImage2D, "glTexImage2D");
    LOAD_REQ(g, DeleteTextures, "glDeleteTextures");
    LOAD_OPT(g, DeleteBuffers, "glDeleteBuffers");
    LOAD_OPT(g, DeleteVertexArrays, "glDeleteVertexArrays");
    LOAD_OPT(g, TexSubImage2D, "glTexSubImage2D");
    LOAD_OPT(g, Enable, "glEnable");
    LOAD_OPT(g, Disable, "glDisable");
    LOAD_OPT(g, BlendFunc, "glBlendFunc");
    LOAD_OPT(g, PixelStorei, "glPixelStorei");
    return true;
fail:
    *failed_name = failed;
    return false;
}

static GLuint compile_shader(OverlayPlugin *p, GLenum type, const char *src) {
    GLuint s = p->gl.CreateShader(type);
    if (!s) return 0;
    p->gl.ShaderSource(s, 1, &src, NULL);
    p->gl.CompileShader(s);
    GLint ok = 0;
    p->gl.GetShaderiv(s, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        char log[512] = {0};
        GLsizei len = 0;
        p->gl.GetShaderInfoLog(s, sizeof(log) - 1, &len, log);
        fprintf(stderr, "[medal-linux] overlay plugin: shader compile failed: %s\n", log);
        p->gl.DeleteShader(s);
        return 0;
    }
    return s;
}

static GLuint try_program(OverlayPlugin *p, const char *vs_src, const char *fs_src) {
    GLuint vs = compile_shader(p, GL_VERTEX_SHADER, vs_src);
    if (!vs) return 0;
    GLuint fs = compile_shader(p, GL_FRAGMENT_SHADER, fs_src);
    if (!fs) { p->gl.DeleteShader(vs); return 0; }
    GLuint prog = p->gl.CreateProgram();
    if (!prog) { p->gl.DeleteShader(vs); p->gl.DeleteShader(fs); return 0; }
    p->gl.AttachShader(prog, vs);
    p->gl.AttachShader(prog, fs);
    p->gl.BindAttribLocation(prog, 0, "pos");
    p->gl.BindAttribLocation(prog, 1, "tc");
    p->gl.LinkProgram(prog);
    p->gl.DeleteShader(vs);
    p->gl.DeleteShader(fs);
    GLint ok = 0;
    p->gl.GetProgramiv(prog, GL_LINK_STATUS, &ok);
    if (!ok) {
        char log[512] = {0};
        GLsizei len = 0;
        p->gl.GetProgramInfoLog(prog, sizeof(log) - 1, &len, log);
        fprintf(stderr, "[medal-linux] overlay plugin: shader link failed: %s\n", log);
        p->gl.DeleteProgram(prog);
        return 0;
    }
    return prog;
}

static const char *VS_ES3 =
    "#version 300 es\n"
    "in vec2 pos;\n"
    "in vec2 tc;\n"
    "out vec2 v_tc;\n"
    "void main() { v_tc = tc; gl_Position = vec4(pos, 0.0, 1.0); }\n";
static const char *FS_ES3 =
    "#version 300 es\n"
    "precision mediump float;\n"
    "in vec2 v_tc;\n"
    "uniform sampler2D overlay_tex;\n"
    "out vec4 out_color;\n"
    "void main() { out_color = texture(overlay_tex, v_tc); }\n";
static const char *VS_GL130 =
    "#version 130\n"
    "in vec2 pos;\n"
    "in vec2 tc;\n"
    "out vec2 v_tc;\n"
    "void main() { v_tc = tc; gl_Position = vec4(pos, 0.0, 1.0); }\n";
static const char *FS_GL130 =
    "#version 130\n"
    "in vec2 v_tc;\n"
    "uniform sampler2D overlay_tex;\n"
    "out vec4 out_color;\n"
    "void main() { out_color = texture(overlay_tex, v_tc); }\n";
static const char *VS_GL120 =
    "#version 120\n"
    "attribute vec2 pos;\n"
    "attribute vec2 tc;\n"
    "varying vec2 v_tc;\n"
    "void main() { v_tc = tc; gl_Position = vec4(pos, 0.0, 1.0); }\n";
static const char *FS_GL120 =
    "#version 120\n"
    "uniform sampler2D overlay_tex;\n"
    "varying vec2 v_tc;\n"
    "void main() { gl_FragColor = texture2D(overlay_tex, v_tc); }\n";

static bool init_gl_resources(OverlayPlugin *p, const gsr_plugin_init_params *params) {
    const char *failed = NULL;
    if (!load_gl(&p->gl, &failed)) {
        fprintf(stderr, "[medal-linux] overlay plugin: failed to load GL functions (%s)\n", failed ? failed : "?");
        return false;
    }
    /* Try the shader flavour matching the context first, then the others */
    const gsr_plugin_graphics_api api = params ? params->graphics_api : GSR_PLUGIN_GRAPHICS_API_EGL_ES;
    GLuint prog = 0;
    if (api == GSR_PLUGIN_GRAPHICS_API_GLX) {
        prog = try_program(p, VS_GL130, FS_GL130);
        if (!prog) prog = try_program(p, VS_GL120, FS_GL120);
        if (!prog) prog = try_program(p, VS_ES3, FS_ES3);
    } else {
        prog = try_program(p, VS_ES3, FS_ES3);
        if (!prog) prog = try_program(p, VS_GL130, FS_GL130);
        if (!prog) prog = try_program(p, VS_GL120, FS_GL120);
    }
    if (!prog) {
        fprintf(stderr, "[medal-linux] overlay plugin: no shader could be compiled\n");
        return false;
    }
    p->program = prog;
    p->uniform_tex = p->gl.GetUniformLocation(prog, "overlay_tex");
    p->gl.GenVertexArrays(1, &p->vao);
    p->gl.BindVertexArray(p->vao);
    p->gl.GenBuffers(1, &p->vbo);
    p->gl.BindBuffer(GL_ARRAY_BUFFER, p->vbo);
    p->gl.BufferData(GL_ARRAY_BUFFER, 16 * (GLsizeiptr)sizeof(GLfloat), NULL, GL_DYNAMIC_DRAW);
    p->gl.EnableVertexAttribArray(0);
    p->gl.VertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 4 * (GLsizei)sizeof(GLfloat), (const void *)0);
    p->gl.EnableVertexAttribArray(1);
    p->gl.VertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, 4 * (GLsizei)sizeof(GLfloat), (const void *)(2 * sizeof(GLfloat)));
    p->gl.BindVertexArray(0);
    if (p->gl.PixelStorei) p->gl.PixelStorei(GL_UNPACK_ALIGNMENT, 1);
    return true;
}

static bool same_stat(struct stat *a, struct stat *b) {
    return a->st_ino == b->st_ino && a->st_size == b->st_size && a->st_mtim.tv_sec == b->st_mtim.tv_sec && a->st_mtim.tv_nsec == b->st_mtim.tv_nsec;
}

static bool read_full(int fd, void *buf, size_t len) {
    size_t done = 0;
    while (done < len) {
        ssize_t n = read(fd, (char *)buf + done, len - done);
        if (n < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        if (n == 0) return false;
        done += (size_t)n;
    }
    return true;
}

static void load_frame(OverlayPlugin *p, OverlayLayer *layer, const char *magic) {
    layer->active = false;
    int fd = open(layer->path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return;
    OverlayFrameHeader h;
    if (!read_full(fd, &h, sizeof(h))) { close(fd); return; }
    if (memcmp(h.magic, magic, 4) != 0 || h.version != 1 || !h.enabled || h.width == 0 || h.height == 0 ||
        h.width > 8192 || h.height > 8192 || h.corner > 3 || h.height_percent == 0 || h.height_percent > 100) {
        close(fd);
        return;
    }
    size_t bytes = (size_t)h.width * (size_t)h.height * 4u;
    if (bytes / 4u / (size_t)h.width != (size_t)h.height) { close(fd); return; }
    unsigned char *data = malloc(bytes);
    if (!data) { close(fd); return; }
    if (!read_full(fd, data, bytes)) { free(data); close(fd); return; }
    close(fd);

    GLuint tex = layer->texture;
    if (!tex) { p->gl.GenTextures(1, &tex); layer->texture = tex; }
    p->gl.BindTexture(GL_TEXTURE_2D, tex);
    p->gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    p->gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    p->gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    p->gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    if (layer->tex_loaded && layer->tex_w == h.width && layer->tex_h == h.height && p->gl.TexSubImage2D && layer->tex_gen == h.generation) {
        /* same picture; keep the uploaded texture */
    } else if (layer->tex_loaded && layer->tex_w == h.width && layer->tex_h == h.height && p->gl.TexSubImage2D) {
        p->gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, (GLsizei)h.width, (GLsizei)h.height, GL_RGBA, GL_UNSIGNED_BYTE, data);
    } else {
        p->gl.TexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, (GLsizei)h.width, (GLsizei)h.height, 0, GL_RGBA, GL_UNSIGNED_BYTE, data);
    }
    p->gl.BindTexture(GL_TEXTURE_2D, 0);
    layer->tex_w = h.width;
    layer->tex_h = h.height;
    layer->tex_gen = h.generation;
    layer->tex_loaded = true;
    layer->corner = h.corner;
    layer->height_percent = h.height_percent;
    layer->active = true;
    free(data);
}

static void refresh_layer(OverlayPlugin *p, OverlayLayer *layer, const char *magic) {
    struct stat st;
    if (stat(layer->path, &st) == 0) {
        if (!layer->stat_valid || !same_stat(&st, &layer->last_stat)) {
            layer->last_stat = st;
            layer->stat_valid = true;
            load_frame(p, layer, magic);
        }
    } else {
        layer->stat_valid = false;
        layer->active = false;
    }
}

static bool layer_ready(const OverlayLayer *layer) {
    return layer->active && layer->tex_loaded && layer->tex_w && layer->tex_h && layer->texture;
}

static void draw_layer(OverlayPlugin *p, OverlayLayer *layer, const gsr_plugin_draw_params *params) {
    if (!layer_ready(layer) || !p->program) return;

    const double vw = (double)params->width, vh = (double)params->height;
    double th = vh * ((double)layer->height_percent / 100.0);
    if (th < 1.0) th = 1.0;
    double tw = th * ((double)layer->tex_w / (double)layer->tex_h);
    const double maxw = vw * 0.96, maxh = vh * 0.96;
    if (tw > maxw) { tw = maxw; th = tw * ((double)layer->tex_h / (double)layer->tex_w); }
    if (th > maxh) { th = maxh; tw = th * ((double)layer->tex_w / (double)layer->tex_h); }
    double margin = vh * 0.03;
    if (margin < 8.0) margin = 8.0;
    double x = (layer->corner == 1 || layer->corner == 3) ? vw - margin - tw : margin;
    double y = (layer->corner == 2 || layer->corner == 3) ? vh - margin - th : margin;
    if (x < 0.0) x = 0.0;
    if (y < 0.0) y = 0.0;
    if (x + tw > vw) x = vw - tw;
    if (y + th > vh) y = vh - th;

    const GLfloat x0 = (GLfloat)(x / vw * 2.0 - 1.0), x1 = (GLfloat)((x + tw) / vw * 2.0 - 1.0);
    /* gpu-screen-recorder composites the plugin framebuffer into the recorded frame with Y inverted (the FBO's
       bottom is the video's top), so map the requested top edge near NDC -1 and the bottom edge higher up. */
    const GLfloat yt = (GLfloat)(-1.0 + y / vh * 2.0), yb = (GLfloat)(-1.0 + (y + th) / vh * 2.0);
    /* Our image's row 0 is the top: GL texture v=0 is row 0, so the requested top edge (which ends up at the FBO
       bottom, and so the top of the video) has v=0. */
    const GLfloat verts[16] = {
        x0, yt, 0.0f, 0.0f,
        x0, yb, 0.0f, 1.0f,
        x1, yt, 1.0f, 0.0f,
        x1, yb, 1.0f, 1.0f,
    };
    p->gl.BindVertexArray(p->vao);
    p->gl.BindBuffer(GL_ARRAY_BUFFER, p->vbo);
    p->gl.BufferSubData(GL_ARRAY_BUFFER, 0, (GLsizeiptr)sizeof(verts), verts);
    p->gl.UseProgram(p->program);
    p->gl.ActiveTexture(GL_TEXTURE0);
    p->gl.BindTexture(GL_TEXTURE_2D, layer->texture);
    p->gl.Uniform1i(p->uniform_tex, 0);
    p->gl.DrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    p->gl.BindTexture(GL_TEXTURE_2D, 0);
    p->gl.BindVertexArray(0);
    p->gl.UseProgram(0);
}

static void draw(const gsr_plugin_draw_params *params, void *userdata) {
    OverlayPlugin *p = userdata;
    if (!p || !p->ok || !params || params->width == 0 || params->height == 0) return;

    refresh_layer(p, &p->camera, "MLCV");
    refresh_layer(p, &p->input, "MLOV");
    if (!layer_ready(&p->camera) && !layer_ready(&p->input)) return;

    if (p->gl.Enable) p->gl.Enable(GL_BLEND);
    if (p->gl.BlendFunc) p->gl.BlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    if (p->gl.Disable) p->gl.Disable(GL_DEPTH_TEST);
    // camera first, input overlay on top when they share a corner
    if (layer_ready(&p->camera)) draw_layer(p, &p->camera, params);
    if (layer_ready(&p->input)) draw_layer(p, &p->input, params);
}

static bool layer_damaged(OverlayLayer *layer) {
    struct stat st;
    if (stat(layer->path, &st) == 0) {
        if (!layer->stat_valid || !same_stat(&st, &layer->last_stat)) return true;
        return false;
    }
    return layer->active;
}

static bool is_damaged(void *userdata) {
    OverlayPlugin *p = userdata;
    if (!p || !p->ok) return false;
    return layer_damaged(&p->camera) || layer_damaged(&p->input);
}

static void clear_damage(void *userdata) {
    (void)userdata;
}

static void set_frame_paths(OverlayPlugin *p) {
    char dir[PATH_MAX] = "";
    const char *env_dir = getenv("MEDALTV_OVERLAY_DIR");
    if (env_dir && env_dir[0]) {
        snprintf(dir, sizeof(dir), "%s", env_dir);
    } else {
        const char *xdg = getenv("XDG_CONFIG_HOME");
        const char *home = getenv("HOME");
        if (xdg && xdg[0]) snprintf(dir, sizeof(dir), "%s/medaltv-linux/overlay", xdg);
        else if (home && home[0]) snprintf(dir, sizeof(dir), "%s/.config/medaltv-linux/overlay", home);
        else snprintf(dir, sizeof(dir), "/tmp");
    }
    snprintf(p->input.path, sizeof(p->input.path), "%s/frame", dir);
    snprintf(p->camera.path, sizeof(p->camera.path), "%s/camera", dir);
}

bool gsr_plugin_init(const gsr_plugin_init_params *params, gsr_plugin_init_return *ret) {
    OverlayPlugin *p = calloc(1, sizeof(*p));
    if (!p) return false;
    set_frame_paths(p);
    p->ok = init_gl_resources(p, params);
    if (!p->ok) {
        /* Never stop gpu-screen-recorder from recording: if the overlay can't be drawn, just draw nothing. */
        fprintf(stderr, "[medal-linux] overlay plugin: disabled (GL setup failed)\n");
    }
    ret->name = "medaltv-overlay";
    ret->version = 1;
    ret->userdata = p;
    ret->draw = draw;
    ret->is_damaged = is_damaged;
    ret->clear_damage = clear_damage;
    return true;
}

void gsr_plugin_deinit(void *userdata) {
    OverlayPlugin *p = userdata;
    if (!p) return;
    if (p->ok) {
        if (p->program) p->gl.DeleteProgram(p->program);
        if (p->input.texture) p->gl.DeleteTextures(1, &p->input.texture);
        if (p->camera.texture) p->gl.DeleteTextures(1, &p->camera.texture);
        if (p->vbo && p->gl.DeleteBuffers) p->gl.DeleteBuffers(1, &p->vbo);
        if (p->vao && p->gl.DeleteVertexArrays) p->gl.DeleteVertexArrays(1, &p->vao);
    }
    free(p);
}
