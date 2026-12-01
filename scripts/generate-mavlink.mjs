/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

/*
 * Generate the MAVLink message and enum definitions the configurator speaks.
 *
 * The firmware builds the "common" dialect from the mavlink/c_library_v2
 * submodule (lib/modules/mavlink). Reading the XML from that same revision
 * keeps the CRC_EXTRA bytes and field layouts identical on both ends; a
 * mismatch would make every frame of the affected message fail its checksum.
 *
 * Only the messages the firmware sends or handles are emitted (MESSAGES
 * below), plus every enum those messages reference and the extra enums in
 * ENUMS. Writes src/js/protocols/mavlink/definitions.ts.
 *
 * Usage:
 *   npm run generate:mavlink [-- <options>]
 *
 *   --xml-dir <path>  Read message_definitions/*.xml from a local checkout of the
 *                     --rev revision, for example
 *                     ../betaflight/lib/modules/mavlink/message_definitions.
 *                     Without it the files are downloaded from c_library_v2 at --rev.
 *   --rev <sha>       c_library_v2 revision (default: the one the firmware pins). The
 *                     output names it as its source.
 *   --out <path>      Output file (default: src/js/protocols/mavlink/definitions.ts).
 *   --check           Do not write; exit 1 if the committed file is stale.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Firmware lib/modules/mavlink submodule pin (betaflight/betaflight#15903).
const DEFAULT_REV = "6b4243f0e54b42ddb1e65df7a3a5e8c99d15ec1f";
const DIALECT = "common.xml";

// What the firmware's telemetry/mavlink*.c and rx/mavlink.c pack or decode.
const MESSAGES = [
    "HEARTBEAT",
    "SYS_STATUS",
    "SYSTEM_TIME",
    "PING",
    "PARAM_REQUEST_READ",
    "PARAM_REQUEST_LIST",
    "PARAM_VALUE",
    "PARAM_SET",
    "GPS_RAW_INT",
    "ATTITUDE",
    "GLOBAL_POSITION_INT",
    "RC_CHANNELS_RAW",
    "MISSION_REQUEST_LIST",
    "MISSION_COUNT",
    "MISSION_CLEAR_ALL",
    "MISSION_ITEM_REACHED",
    "MISSION_ACK",
    "MISSION_SET_CURRENT",
    "MISSION_CURRENT",
    "MISSION_REQUEST_INT",
    "GPS_GLOBAL_ORIGIN",
    "MANUAL_CONTROL",
    "RC_CHANNELS_OVERRIDE",
    "MISSION_ITEM_INT",
    "VFR_HUD",
    "COMMAND_INT",
    "COMMAND_LONG",
    "COMMAND_ACK",
    "RADIO_STATUS",
    "TIMESYNC",
    "BATTERY_STATUS",
    "AUTOPILOT_VERSION",
    "HOME_POSITION",
    "MESSAGE_INTERVAL",
    "EXTENDED_SYS_STATE",
    "STATUSTEXT",
    "PROTOCOL_VERSION",
    "PARAM_ERROR",
    "COMPONENT_INFORMATION",
    "AVAILABLE_MODES",
    "AVAILABLE_MODES_MONITOR",
];

// Enums a client needs that no emitted field references by name.
const ENUMS = [
    "MAV_CMD",
    "MAV_COMPONENT",
    "MAV_PROTOCOL_CAPABILITY",
    "MAV_PARAM_TYPE",
    "MAV_PARAM_ERROR",
    "MAV_STANDARD_MODE",
    "MAV_MODE_PROPERTY",
    "MAV_SYS_STATUS_SENSOR",
    "PARAM_ACK",
    "PREFLIGHT_STORAGE_PARAMETER_ACTION",
    "MAV_DO_REPOSITION_FLAGS",
    "SPEED_TYPE",
];

const TYPE_SIZE = {
    char: 1,
    int8_t: 1,
    uint8_t: 1,
    int16_t: 2,
    uint16_t: 2,
    int32_t: 4,
    uint32_t: 4,
    float: 4,
    int64_t: 8,
    uint64_t: 8,
    double: 8,
};

const OPTIONS_WITH_VALUE = new Set(["--xml-dir", "--rev", "--out"]);

function parseArgs(argv) {
    const args = { xmlDir: null, rev: DEFAULT_REV, out: "src/js/protocols/mavlink/definitions.ts", check: false };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--check") {
            args.check = true;
        } else if (OPTIONS_WITH_VALUE.has(arg)) {
            const value = argv[++i];
            // An option in place of the value means the value is missing (a path like --x is given as ./--x).
            if (!value || value === "--check" || OPTIONS_WITH_VALUE.has(value)) {
                throw new Error(`${arg} needs a value`);
            }
            args[{ "--xml-dir": "xmlDir", "--rev": "rev", "--out": "out" }[arg]] = value;
        } else {
            throw new Error(`Unknown option: ${arg}`);
        }
    }
    return args;
}

async function loadXml(args, file) {
    if (args.xmlDir) {
        return readFileSync(path.join(args.xmlDir, file), "utf8");
    }
    const url = `https://raw.githubusercontent.com/mavlink/c_library_v2/${args.rev}/message_definitions/${file}`;
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`${url}: HTTP ${response.status}`);
    }
    return response.text();
}

function attributes(text) {
    const attrs = {};
    for (const [, name, value] of text.matchAll(/([\w:-]+)="([^"]*)"/g)) {
        attrs[name] = value;
    }
    return attrs;
}

/** Loads a dialect and everything it includes, parents first, each file once. */
async function loadDialect(args, file, seen = new Set()) {
    if (seen.has(file)) {
        return [];
    }
    seen.add(file);
    const xml = (await loadXml(args, file)).replaceAll(/<!--[\s\S]*?-->/g, "");
    const docs = [];
    for (const [, include] of xml.matchAll(/<include>\s*([^<\s]+)\s*<\/include>/g)) {
        docs.push(...(await loadDialect(args, include, seen)));
    }
    docs.push({ file, xml });
    return docs;
}

function parseMessages(docs) {
    const messages = new Map();
    for (const { file, xml } of docs) {
        for (const [, head, body] of xml.matchAll(/<message\s+([^>]*)>([\s\S]*?)<\/message>/g)) {
            const { id, name } = attributes(head);
            const fields = [];
            let extension = false;
            for (const [token, fieldHead] of body.matchAll(
                /<extensions\s*\/>|<field\s+([^>]*?)(?:\/>|>[\s\S]*?<\/field>)/g,
            )) {
                if (token.startsWith("<extensions")) {
                    extension = true;
                    continue;
                }
                const attrs = attributes(fieldHead);
                const match = /^([a-z0-9_]+?)(?:\[(\d+)\])?$/.exec(attrs.type);
                if (!match) {
                    throw new Error(`${file}: ${name}.${attrs.name}: unparsed type ${attrs.type}`);
                }
                const mavlinkVersion = match[1] === "uint8_t_mavlink_version";
                const type = mavlinkVersion ? "uint8_t" : match[1];
                if (!(type in TYPE_SIZE)) {
                    throw new Error(`${file}: ${name}.${attrs.name}: unknown type ${type}`);
                }
                fields.push({
                    name: attrs.name,
                    type,
                    arrayLength: match[2] ? Number(match[2]) : 0,
                    extension,
                    enum: attrs.enum ?? null,
                    mavlinkVersion,
                });
            }
            messages.set(name, { id: Number(id), name, fields });
        }
    }
    return messages;
}

function parseEnums(docs) {
    const enums = new Map();
    for (const { xml } of docs) {
        for (const [, head, body] of xml.matchAll(/<enum\s+([^>]*)>([\s\S]*?)<\/enum>/g)) {
            const { name } = attributes(head);
            // A dialect may extend an enum another file declares.
            const entries = enums.get(name) ?? [];
            for (const [, entryHead] of body.matchAll(/<entry\s+([^>]*?)(?:\/>|>[\s\S]*?<\/entry>)/g)) {
                const attrs = attributes(entryHead);
                const value = Number(attrs.value);
                if (!Number.isSafeInteger(value)) {
                    throw new Error(`${name}.${attrs.name}: unsupported value ${attrs.value}`);
                }
                entries.push({ name: attrs.name, value });
            }
            enums.set(name, entries);
        }
    }
    return enums;
}

function crcAccumulate(byte, crc) {
    let tmp = byte ^ (crc & 0xff);
    tmp = (tmp ^ (tmp << 4)) & 0xff;
    return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
}

function crcString(text, crc) {
    for (const ch of text) {
        crc = crcAccumulate(ch.charCodeAt(0), crc);
    }
    return crc;
}

/** Wire order: base fields by element size, largest first (stable), then extensions as declared. */
function layout(message) {
    const base = message.fields.filter((f) => !f.extension);
    const ordered = [
        ...base.toSorted((a, b) => TYPE_SIZE[b.type] - TYPE_SIZE[a.type]),
        ...message.fields.filter((f) => f.extension),
    ];
    let offset = 0;
    let minLength = 0;
    for (const field of ordered) {
        field.offset = offset;
        offset += TYPE_SIZE[field.type] * Math.max(field.arrayLength, 1);
        if (!field.extension) {
            minLength = offset;
        }
    }

    // CRC_EXTRA seeds the checksum with the message's name and base-field layout.
    let crc = crcString(`${message.name} `, 0xffff);
    for (const field of ordered.filter((f) => !f.extension)) {
        crc = crcString(`${field.type} `, crc);
        crc = crcString(`${field.name} `, crc);
        if (field.arrayLength) {
            crc = crcAccumulate(field.arrayLength, crc);
        }
    }
    const crcExtra = (crc & 0xff) ^ (crc >> 8);
    return { ...message, fields: ordered, crcExtra, minLength, maxLength: offset };
}

function tsType(field) {
    if (field.type === "char" && field.arrayLength) {
        return "string";
    }
    const scalar = field.type === "int64_t" || field.type === "uint64_t" ? "bigint" : "number";
    return field.arrayLength ? `${scalar}[]` : scalar;
}

/** Strips the enum's name from its entries when every entry carries it and stays a valid identifier. */
function entryKeys(name, entries) {
    const prefix = `${name}_`;
    const stripped = entries.map((e) => e.name.slice(prefix.length));
    const strip =
        entries.every((e) => e.name.startsWith(prefix)) && stripped.every((s) => /^[A-Z_][A-Z0-9_]*$/.test(s));
    return strip ? stripped : entries.map((e) => e.name);
}

function render(args, messages, enums, frameInfo) {
    const lines = [];
    const out = (line = "") => lines.push(line);

    out(LICENSE);
    out();
    out("// Generated by scripts/generate-mavlink.mjs. Do not edit; run `npm run generate:mavlink`.");
    const pin = args.rev === DEFAULT_REV ? " (the firmware's lib/modules/mavlink pin)" : "";
    out(`// Source: mavlink/c_library_v2@${args.rev}, ${DIALECT} dialect${pin}.`);
    out();
    out(
        'export type MavlinkFieldType = "char" | "int8_t" | "uint8_t" | "int16_t" | "uint16_t" | "int32_t" | "uint32_t" | "float" | "int64_t" | "uint64_t" | "double";',
    );
    out();
    out("export interface MavlinkFieldDef {");
    out("    readonly name: string;");
    out("    readonly type: MavlinkFieldType;");
    out("    /** 0 for a scalar. */");
    out("    readonly arrayLength: number;");
    out("    /** Byte offset in the untruncated payload. */");
    out("    readonly offset: number;");
    out("    /** MAVLink 2 extension field: not part of CRC_EXTRA, and zero when a sender omits it. */");
    out("    readonly extension: boolean;");
    out("}");
    out();
    out("export interface MavlinkMessageDef {");
    out("    readonly id: number;");
    out("    readonly crcExtra: number;");
    out("    /** Payload length without extensions: the MAVLink 1 length. */");
    out("    readonly minLength: number;");
    out("    readonly maxLength: number;");
    out("    readonly fields: readonly MavlinkFieldDef[];");
    out("}");
    out();
    out("export const MAVLINK_MESSAGES = {");
    for (const m of messages) {
        out(`    ${m.name}: {`);
        out(`        id: ${m.id},`);
        out(`        crcExtra: ${m.crcExtra},`);
        out(`        minLength: ${m.minLength},`);
        out(`        maxLength: ${m.maxLength},`);
        out("        fields: [");
        for (const f of m.fields) {
            out(
                `            { name: "${f.name}", type: "${f.type}", arrayLength: ${f.arrayLength}, offset: ${f.offset}, extension: ${f.extension} },`,
            );
        }
        out("        ],");
        out("    },");
    }
    out("} as const satisfies Record<string, MavlinkMessageDef>;");
    out();
    out("/** Decoded fields of each message. A frame that omits an extension decodes it as zero. */");
    out("export interface MavlinkMessagePayloads {");
    for (const m of messages) {
        out(`    ${m.name}: {`);
        for (const f of m.fields) {
            const note = f.enum ? ` // ${f.enum}` : "";
            out(`        ${f.name}: ${tsType(f)};${note}`);
        }
        out("    };");
    }
    out("}");
    out();
    out("/** Fields on the wire as a float, alone or in an array: the fields that take a Float32Bits. */");
    out("export interface MavlinkFloatFields {");
    for (const m of messages) {
        const floats = m.fields.filter((f) => f.type === "float").map((f) => `"${f.name}"`);
        out(`    ${m.name}: ${floats.length ? floats.join(" | ") : "never"};`);
    }
    out("}");
    out();
    out("/**");
    out(
        " * Framing of every message in the dialect, decoded or not, by id: [CRC_EXTRA, MAVLink 1 length, full length].",
    );
    out(" * A parser checks a frame it does not decode against it, and skips it whole.");
    out(" */");
    out("export const MAVLINK_FRAME_INFO: ReadonlyMap<number, readonly [number, number, number]> = new Map([");
    for (const m of frameInfo) {
        out(`    [${m.id}, [${m.crcExtra}, ${m.minLength}, ${m.maxLength}]],`);
    }
    out("]);");
    out();
    out("/** Fields an encoder may leave out: the extensions, and the mavlink_version the protocol fills in. */");
    out("export interface MavlinkOptionalFields {");
    for (const m of messages) {
        const optional = m.fields.filter((f) => f.extension || f.mavlinkVersion).map((f) => `"${f.name}"`);
        out(`    ${m.name}: ${optional.length ? optional.join(" | ") : "never"};`);
    }
    out("}");

    for (const [name, entries] of enums) {
        const keys = entryKeys(name, entries);
        out();
        out(`export const ${name} = {`);
        entries.forEach((e, i) => out(`    ${keys[i]}: ${e.value},`));
        out("} as const;");
    }
    out();
    return lines.join("\n");
}

const LICENSE = `/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */`;

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const docs = await loadDialect(args, DIALECT);
    const allMessages = parseMessages(docs);
    const allEnums = parseEnums(docs);

    const messages = MESSAGES.map((name) => {
        const message = allMessages.get(name);
        if (!message) {
            throw new Error(`Message ${name} is not in the ${DIALECT} dialect`);
        }
        return layout(message);
    }).sort((a, b) => a.id - b.id);

    const enumNames = new Set(ENUMS);
    for (const m of messages) {
        for (const f of m.fields) {
            if (f.enum) {
                enumNames.add(f.enum);
            }
        }
    }
    const enums = new Map();
    for (const name of [...enumNames].sort()) {
        const entries = allEnums.get(name);
        if (!entries) {
            throw new Error(`Enum ${name} is not in the ${DIALECT} dialect`);
        }
        enums.set(name, entries);
    }

    const frameInfo = [...allMessages.values()].map(layout).sort((a, b) => a.id - b.id);

    const outPath = path.resolve(ROOT, args.out);
    const output = await format(render(args, messages, enums, frameInfo), {
        ...(await resolveConfig(outPath, { editorconfig: true })),
        filepath: outPath,
    });
    if (args.check) {
        const current = existsSync(outPath) ? readFileSync(outPath, "utf8") : "";
        if (current !== output) {
            console.error(`${args.out} is stale; run the same command without --check to regenerate it`);
            process.exit(1);
        }
        console.log(`${args.out} is up to date`);
        return;
    }
    writeFileSync(outPath, output);
    console.log(`Wrote ${args.out}: ${messages.length} messages, ${enums.size} enums`);
}

await main();
