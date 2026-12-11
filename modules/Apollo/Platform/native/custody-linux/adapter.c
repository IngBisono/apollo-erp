// Apollo proprietary code. See ADR-0013 and THIRD_PARTY_NOTICES.md.
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <linux/fs.h>
#include <linux/openat2.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/xattr.h>
#include <unistd.h>

// The backup format (backupRelativePath) admits 1024 UTF-16 units: at most 3 UTF-8 bytes each, and
// at most 512 components of one unit plus a separator. Keep both limits at or above those bounds.
enum { MAX_DIRECTORIES = 20000, MAX_DEPTH = 512, MAX_PATH = 3072, MAX_COMMAND = 2048 };

struct directory {
    struct stat observed;
    const char *path;
    size_t parent;
    size_t root;
    size_t depth;
    int root_fd;
    const char *anchor;
};

struct session {
    struct directory *directories;
    size_t count;
    uid_t uid;
    int slash;
};

static void fail(const char *operation)
{
    fprintf(stderr, "custody-linux: %s (errno %d)\n", operation, errno);
    exit(EXIT_FAILURE);
}

static void require(bool valid, const char *operation)
{
    if (!valid) {
        errno = EINVAL;
        fail(operation);
    }
}

#ifdef APOLLO_CUSTODY_TEST_INJECTION
// Test-only rendezvous, compiled out of release builds. APOLLO_CUSTODY_INJECT is "point:prefix". At the
// named point, while those FIFOs exist, the process signals PREFIX.reached and waits on PREFIX.resume.
// A prefix of ! simulates process loss at the injection point.
static void inject(const char *point)
{
    const char *cursor = getenv("APOLLO_CUSTODY_INJECT");
    size_t length = strlen(point);
    // Several points may be listed as "point:prefix;point:prefix".
    while (cursor && !(strncmp(cursor, point, length) == 0 && cursor[length] == ':')) {
        cursor = strchr(cursor, ';');
        if (cursor) ++cursor;
    }
    if (!cursor) return;
    const char *prefix = cursor + length + 1;
    const int prefix_length = (int)strcspn(prefix, ";");
    if (prefix_length == 1 && *prefix == '!') _exit(86);
    const char *suffixes[] = {".reached", ".resume"};
    for (int i = 0; i < 2; ++i) {
        char name[256];
        require(snprintf(name, sizeof(name), "%.*s%s", prefix_length, prefix, suffixes[i]) < (int)sizeof(name), "inject");
        if (!i && access(name, F_OK) < 0) return; // Armed only while the test keeps the FIFOs in place.
        int fd = open(name, i ? O_RDONLY : O_WRONLY);
        if (fd < 0) fail("inject open");
        char byte = 'x';
        if ((i ? read(fd, &byte, 1) : write(fd, &byte, 1)) != 1) fail("inject rendezvous");
        close(fd);
    }
}
#else
#define inject(point) ((void)0)
#endif

static uintmax_t number(const char *value)
{
    require(value && *value && strspn(value, "0123456789") == strlen(value), "number");
    errno = 0;
    uintmax_t result = strtoumax(value, NULL, 10);
    if (errno) fail("number");
    return result;
}

static bool component(const char *name)
{
    if (!name || !*name || strlen(name) > 255 || !strcmp(name, ".") || !strcmp(name, "..")) return false;
    for (const unsigned char *byte = (const unsigned char *)name; *byte; ++byte)
        if (*byte < 32 || *byte == 127 || *byte == '/' || *byte == '\\') return false;
    return true;
}

static int open_anchored(int parent, const char *path, int flags, mode_t mode, bool root)
{
    const struct open_how how = {
        .flags = (unsigned int)(flags | O_CLOEXEC | ((flags & O_PATH) ? 0 : O_NONBLOCK)),
        .mode = mode,
        // An installation root may itself be on a dedicated mount. Descendants may not cross mounts.
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | (root ? 0 : RESOLVE_NO_XDEV),
    };
    return (int)syscall(SYS_openat2, parent, path, &how, sizeof(how));
}

static int opened(int parent, const char *path, int flags, mode_t mode)
{
    int fd = open_anchored(parent, path, flags, mode, false);
    if (fd < 0) fail("openat2 object");
    return fd;
}

static void close_fd(int fd)
{
    if (close(fd) < 0) fail("close");
}

static struct stat inspect(int fd)
{
    struct stat info;
    if (fstat(fd, &info) < 0) fail("fstat");
    require(S_ISDIR(info.st_mode) || (S_ISREG(info.st_mode) && info.st_nlink == 1), "type or link count");
    require(info.st_size >= 0, "size");
    const char *attributes[] = {"system.posix_acl_access", "system.posix_acl_default"};
    for (size_t i = 0; i < sizeof(attributes) / sizeof(*attributes); ++i) {
        if (fgetxattr(fd, attributes[i], NULL, 0) >= 0) require(false, "extended ACL");
        if (errno != ENODATA && errno != EOPNOTSUPP) fail("fgetxattr");
    }
    return info;
}

static bool same_object(struct stat a, struct stat b)
{
    return a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_mode == b.st_mode &&
           a.st_uid == b.st_uid && a.st_gid == b.st_gid;
}

static bool same_file(struct stat a, struct stat b)
{
    return same_object(a, b) && a.st_size == b.st_size &&
           a.st_mtim.tv_sec == b.st_mtim.tv_sec && a.st_mtim.tv_nsec == b.st_mtim.tv_nsec &&
           a.st_ctim.tv_sec == b.st_ctim.tv_sec && a.st_ctim.tv_nsec == b.st_ctim.tv_nsec;
}

static void report(struct stat info)
{
    if (printf("%c %" PRIuMAX " %" PRIuMAX " %" PRIuMAX " %" PRIuMAX " %u %" PRIuMAX "\n",
               S_ISDIR(info.st_mode) ? 'd' : 'f', (uintmax_t)info.st_dev, (uintmax_t)info.st_ino,
               (uintmax_t)info.st_uid, (uintmax_t)info.st_gid,
               (unsigned)(info.st_mode & 07777), (uintmax_t)info.st_size) < 0) fail("report");
}

static void relative_path(const struct directory *parent, const char *name, char path[MAX_PATH + 1])
{
    require(component(name), "component");
    int length = snprintf(path, MAX_PATH + 1, "%s%s%s",
                          parent->path, parent->depth == 0 ? "" : "/", name);
    require(length > 0 && length <= MAX_PATH, "path length");
}

static int directory_fd(const struct session *session, size_t id)
{
    const struct directory *directory = &session->directories[id];
    const struct directory *anchor = &session->directories[directory->root];
    int current = open_anchored(session->slash, anchor->anchor, O_RDONLY | O_DIRECTORY, 0, true);
    if (current < 0) fail("openat2 anchor");
    require(same_object(anchor->observed, inspect(current)), "anchor identity");
    close_fd(current);
    int root = anchor->root_fd;
    int result = -1;
    for (;;) {
        int fd = opened(root, directory->depth ? directory->path : ".", O_RDONLY | O_DIRECTORY, 0);
        require(same_object(directory->observed, inspect(fd)), "directory identity");
        if (result < 0) result = fd;
        else close_fd(fd);
        if (!directory->depth) return result;
        directory = &session->directories[directory->parent];
    }
}

static struct stat verify_entry(const struct session *session, size_t parent, const char *name,
                                const char *path, int fd)
{
    int root = session->directories[session->directories[parent].root].root_fd;
    struct stat info = inspect(fd);
    int check = opened(root, path, O_RDONLY, 0);
    require(same_object(info, inspect(check)), "entry identity");
    close_fd(check);
    int check_parent = directory_fd(session, parent);
    check = opened(check_parent, name, O_RDONLY, 0);
    require(same_object(info, inspect(check)), "entry identity");
    close_fd(check);
    close_fd(check_parent);
    return info;
}

static void sync_fd(int fd)
{
    if (fsync(fd) < 0) fail("fsync");
}

static void report_mount_id(int fd)
{
    char path[64];
    require(snprintf(path, sizeof(path), "/proc/self/fdinfo/%d", fd) < (int)sizeof(path), "fdinfo path");
    int info = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (info < 0) fail("open fdinfo");
    FILE *stream = fdopen(info, "r");
    if (!stream) fail("fdopen fdinfo");
    char line[256];
    bool found = false;
    while (fgets(line, sizeof(line), stream)) {
        size_t line_length = strlen(line);
        if (line_length == sizeof(line) - 1 && line[line_length - 1] != '\n') {
            int ch;
            while ((ch = fgetc(stream)) != EOF && ch != '\n') {}
            continue;
        }
        if (strncmp(line, "mnt_id:", 7) != 0) continue;
        char *value = line + 7;
        while (*value == ' ' || *value == '\t') ++value;
        size_t len = strcspn(value, " \t\r\n");
        require(len > 0 && (value[len] == '\n' || value[len] == '\0'), "mnt_id format");
        value[len] = '\0';
        uintmax_t id = number(value);
        if (printf("%" PRIuMAX "\n", id) < 0) fail("report mount-id");
        found = true;
        break;
    }
    if (ferror(stream)) fail("read fdinfo");
    if (fclose(stream) == EOF) fail("close fdinfo");
    require(found, "mnt_id");
}

static void apply_metadata(int fd, struct stat before, uid_t uid, const char *group, const char *permissions)
{
    uintmax_t value = number(group);
    gid_t gid = (gid_t)value;
    require((uintmax_t)gid == value && gid != (gid_t)-1, "gid");
    value = number(permissions);
    mode_t mode = (mode_t)value;
    require(S_ISDIR(before.st_mode) ? (value == 0700 || value == 0750 || value == 02770) :
                                    (value == 0600 || value == 0640 || value == 0660), "mode");
    if (fchown(fd, uid, gid) < 0) fail("fchown");
    if (S_ISDIR(before.st_mode)) inject("directory-group-applied");
    if (fchmod(fd, mode) < 0) fail("fchmod");
    struct stat after = inspect(fd);
    require(after.st_dev == before.st_dev && after.st_ino == before.st_ino &&
            after.st_uid == uid && after.st_gid == gid && (after.st_mode & 07777) == mode,
            "applied metadata");
    sync_fd(fd);
}

static void copy_bytes(FILE *source, FILE *destination, uintmax_t remaining)
{
    char buffer[65536];
    while (remaining) {
        size_t length = remaining > sizeof(buffer) ? sizeof(buffer) : (size_t)remaining;
        if (fread(buffer, 1, length, source) != length) fail("read bytes");
        if (fwrite(buffer, 1, length, destination) != length) fail("write bytes");
        remaining -= length;
    }
}

static void list_directory(const struct session *session, size_t id, int fd)
{
    const struct stat before = inspect(fd);
    DIR *stream = fdopendir(fd);
    if (!stream) fail("fdopendir");
    for (;;) {
        errno = 0;
        struct dirent *entry = readdir(stream);
        if (!entry) {
            if (errno) fail("readdir");
            break;
        }
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
        require(component(entry->d_name), "directory entry");
        if (printf("%" PRIuMAX "\t%s\n", (uintmax_t)entry->d_ino, entry->d_name) < 0) fail("list");
    }
    // An empty or partial listing is only meaningful if the directory stayed the same object with
    // the same contents: recheck the open descriptor and the path resolved again from its anchor.
    inject("list-enumerated");
    require(same_file(before, inspect(dirfd(stream))), "directory changed");
    int current = directory_fd(session, id);
    require(same_file(before, inspect(current)), "directory changed");
    close_fd(current);
    if (closedir(stream) < 0) fail("closedir");
}

static void remember(struct session *session, size_t parent, const char *path, struct stat info)
{
    require(session->count < MAX_DIRECTORIES && session->directories[parent].depth < MAX_DEPTH,
            "directory limit");
    char *name = strdup(path);
    if (!name) fail("strdup");
    size_t id = session->count++;
    session->directories[id] = (struct directory){
        .path = name, .observed = info, .root = session->directories[parent].root, .parent = parent,
        .depth = session->directories[parent].depth + 1, .root_fd = -1,
    };
    if (printf("%zu\n", id) < 0) fail("directory id");
}

static size_t directory_id(const struct session *session, const char *value)
{
    uintmax_t id = number(value);
    require(id < session->count, "unknown directory");
    return (size_t)id;
}

static void rename_entry(struct session *session, size_t parent, int fd, const char *name,
                         size_t destination, const char *new_name, struct stat info, bool sync)
{
    char path[MAX_PATH + 1];
    relative_path(&session->directories[destination], new_name, path);
    int target = directory_fd(session, destination);
    if (syscall(SYS_renameat2, fd, name, target, new_name, RENAME_NOREPLACE) < 0) fail("renameat2");
    inject("rename-moved");
    int child = opened(target, new_name, O_RDONLY, 0);
    require(same_object(info, verify_entry(session, destination, new_name, path, child)), "published identity");
    if (sync) {
        sync_fd(target);
        sync_fd(fd);
    }
    close_fd(directory_fd(session, parent));
    close_fd(child);
    close_fd(target);
}

static void create_entry(struct session *session, char **field, size_t parent, int parent_fd,
                         const char *path, bool directory)
{
    const struct directory *anchor = &session->directories[session->directories[parent].root];
    require((anchor->observed.st_mode & 07777) == 0700 && anchor->observed.st_gid == getegid(),
            "private extraction anchor");
    const char *name = field[2];
    int fd;
    inject("before-create");
    if (directory) {
        // mkdirat has no resolution flags, so it can only act through the validated parent. Confirm the
        // new directory is where the anchored path says, and remove it if the parent moved meanwhile.
        if (mkdirat(parent_fd, name, 0700) < 0) fail("mkdirat");
        inject("directory-created");
        fd = opened(parent_fd, name, O_RDONLY | O_DIRECTORY, 0);
        const struct stat made = inspect(fd);
        int found = open_anchored(anchor->root_fd, path, O_RDONLY | O_DIRECTORY, 0, false);
        bool inside = found >= 0;
        if (inside) {
            struct stat seen;
            inside = fstat(found, &seen) == 0 && same_object(made, seen);
            close_fd(found);
        }
        if (!inside) {
            // Remove only the directory just created: the name may have been replaced since.
            struct stat present;
            inject("before-rollback");
            if (fstatat(parent_fd, name, &present, AT_SYMLINK_NOFOLLOW) < 0) fail("rollback fstatat");
            require(present.st_dev == made.st_dev && present.st_ino == made.st_ino, "rollback identity");
            if (unlinkat(parent_fd, name, AT_REMOVEDIR) < 0) fail("rollback unlinkat");
            require(false, "created outside candidate");
        }
    } else {
        // Files are created from the pinned extraction root with the full relative path.
        fd = open_anchored(anchor->root_fd, path, O_WRONLY | O_CREAT | O_EXCL, 0600, false);
        if (fd < 0) fail("openat2 create");
        inject("file-created");
    }
    struct stat info = verify_entry(session, parent, name, path, fd);
    require(directory == S_ISDIR(info.st_mode) && info.st_uid == session->uid &&
            (info.st_mode & 0777) == (directory ? 0700 : 0600), "created entry");
    if (directory) {
        apply_metadata(fd, info, session->uid, field[3], field[4]);
        info = verify_entry(session, parent, name, path, fd);
        report(info);
        remember(session, parent, path, info);
        close_fd(fd);
    } else {
        FILE *stream = fdopen(fd, "wb");
        if (!stream) fail("fdopen write");
        copy_bytes(stdin, stream, number(field[5]));
        if (fflush(stream) == EOF) fail("flush bytes");
        apply_metadata(fd, info, session->uid, field[3], field[4]);
        report(verify_entry(session, parent, name, path, fd));
        if (fclose(stream) == EOF) fail("close output");
    }
    sync_fd(parent_fd);
}

static void entry_command(struct session *session, char **field, size_t count, size_t parent, int parent_fd)
{
    const char *command = field[0];
    require(count >= 3, "entry arguments");
    const char *name = field[2];
    char path[MAX_PATH + 1];
    relative_path(&session->directories[parent], name, path);

    if (!strcmp(command, "lookup")) {
        require(count == 3, "lookup arguments");
        if (!strcmp(name, "checkpoints")) inject("lookup-checkpoints");
        int child = open_anchored(parent_fd, name, O_PATH | O_NOFOLLOW, 0, false);
        if (child < 0) {
            if (errno != ENOENT) fail("lookup");
            if (puts("-") == EOF) fail("report absence");
        } else {
            struct stat info;
            if (fstat(child, &info) < 0) fail("lookup fstat");
            if (printf("%" PRIuMAX "\n", (uintmax_t)info.st_ino) < 0) fail("report lookup inode");
            close_fd(child);
        }
        return;
    }
    bool mkdir = !strcmp(command, "mkdir");
    if (mkdir || !strcmp(command, "write")) {
        require(count == (mkdir ? 5U : 6U), "create arguments");
        create_entry(session, field, parent, parent_fd, path, mkdir);
        return;
    }
    int child = opened(parent_fd, name, O_RDONLY, 0);
    struct stat info = verify_entry(session, parent, name, path, child);
    require(count >= 4 && (uintmax_t)info.st_ino == number(field[3]), "observed inode");
    if (!strcmp(command, "dir")) {
        require(count == 4 && S_ISDIR(info.st_mode), "directory arguments");
        report(info);
        remember(session, parent, path, info);
    } else if (!strcmp(command, "stat")) {
        require(count == 4, "stat arguments");
        report(info);
    } else if (!strcmp(command, "read")) {
        require(count == 4 && S_ISREG(info.st_mode), "read arguments");
        FILE *stream = fdopen(child, "rb");
        if (!stream) fail("fdopen read");
        report(info);
        if (fflush(stdout) == EOF) fail("flush read header");
        copy_bytes(stream, stdout, (uintmax_t)info.st_size);
        // Every payload byte must have left the process before stability is certified.
        if (fflush(stdout) == EOF || ferror(stdout)) fail("flush read bytes");
        inject("read-flushed");
        require(same_file(info, verify_entry(session, parent, name, path, child)), "file changed");
        if (fclose(stream) == EOF) fail("close input");
        return;
    } else if (!strcmp(command, "flush")) {
        // Make the contents of a verified regular file durable. The caller syncs the parent.
        require(count == 4 && S_ISREG(info.st_mode), "flush arguments");
        sync_fd(child);
    } else if (!strcmp(command, "metadata")) {
        require(count == 6 && S_ISREG(info.st_mode) && info.st_uid == session->uid, "metadata arguments");
        apply_metadata(child, info, session->uid, field[4], field[5]);
        report(verify_entry(session, parent, name, path, child));
        sync_fd(parent_fd);
    } else if (!strcmp(command, "rename") || !strcmp(command, "publish")) {
        bool sync = !strcmp(command, "rename");
        require(count == 6 && (sync || S_ISDIR(info.st_mode)), "rename arguments");
        rename_entry(session, parent, parent_fd, name, directory_id(session, field[4]), field[5], info, sync);
    } else if (!strcmp(command, "remove")) {
        require(count == 4, "remove arguments");
        if (unlinkat(parent_fd, name, S_ISDIR(info.st_mode) ? AT_REMOVEDIR : 0) < 0) fail("unlinkat");
        inject("remove-unlinked");
        sync_fd(parent_fd);
    } else {
        require(false, "unknown command");
    }
    close_fd(child);
}

static bool command(struct session *session)
{
    char line[MAX_COMMAND];
    size_t length = 0;
    for (;;) {
        int byte = fgetc(stdin);
        if (byte == EOF) {
            if (ferror(stdin)) fail("read command");
            require(length == 0, "incomplete command");
            return false;
        }
        if (byte == '\n') break;
        require(byte != '\0' && length + 1 < sizeof(line), "command length");
        line[length++] = (char)byte;
    }
    line[length] = '\0';
    char *cursor = line;
    char *field[6];
    size_t count = 0;
    while (cursor) {
        require(count < sizeof(field) / sizeof(*field), "field count");
        field[count++] = strsep(&cursor, "\t");
    }
    require(count >= 2, "arguments");
    size_t parent = directory_id(session, field[1]);
    int fd = directory_fd(session, parent);
    if (!strcmp(field[0], "list")) {
        require(count == 2, "list arguments");
        list_directory(session, parent, fd);
    } else {
        if (!strcmp(field[0], "sync")) {
            require(count == 2, "sync arguments");
            sync_fd(fd);
        } else if (!strcmp(field[0], "mount-id")) {
            require(count == 2, "mount-id arguments");
            report_mount_id(fd);
        } else if (!strcmp(field[0], "dir-metadata")) {
            require(count == 4, "dir-metadata arguments");
            struct stat info = inspect(fd);
            require(S_ISDIR(info.st_mode) && info.st_uid == session->uid, "directory owner");
            apply_metadata(fd, info, session->uid, field[2], field[3]);
            struct stat after = inspect(fd);
            session->directories[parent].observed = after;
            report(after);
        } else entry_command(session, field, count, parent, fd);
        close_fd(fd);
    }
    if (puts("OK") == EOF || fflush(stdout) == EOF) fail("flush response");
    return true;
}

int main(int argc, char **argv)
{
    // Each absolute anchor has an identity from the installation preflight.
    require((argc == 4 || argc == 7) && geteuid() != 0 && geteuid() == getuid() &&
            getegid() == getgid(), "invocation");
    umask(0077);
    struct session session = { .uid = geteuid(), .directories = calloc(MAX_DIRECTORIES, sizeof(struct directory)) };
    if (!session.directories) fail("calloc");
    session.slash = open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (session.slash < 0) fail("open filesystem root");
    for (int i = 1; i < argc; i += 3) {
        require(argv[i][0] == '/' && argv[i][1] && argv[i][1] != '/', "anchor path");
        int fd = open_anchored(session.slash, argv[i] + 1, O_RDONLY | O_DIRECTORY, 0, true);
        if (fd < 0) fail("openat2 anchor");
        struct stat info = inspect(fd);
        require(info.st_uid == session.uid && (info.st_mode & 0022) == 0 &&
                (uintmax_t)info.st_dev == number(argv[i + 1]) &&
                (uintmax_t)info.st_ino == number(argv[i + 2]), "anchor identity");
        size_t id = session.count++;
        session.directories[id] = (struct directory){
            .observed = info, .path = "", .root = id, .root_fd = fd, .anchor = argv[i] + 1,
        };
        report(info);
    }
    inject("anchors-opened");
    if (puts("OK") == EOF || fflush(stdout) == EOF) fail("flush anchors");
    while (command(&session)) {}
    for (size_t i = 0; i < session.count; ++i) {
        if (session.directories[i].depth) free((void *)session.directories[i].path);
        else close_fd(session.directories[i].root_fd);
    }
    free(session.directories);
    close_fd(session.slash);
    return EXIT_SUCCESS;
}
