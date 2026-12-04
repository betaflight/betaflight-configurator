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

/**
 * The CLI setting behind each MAVLink parameter, in the firmware's list order. Mirrors `mavParams[]` in
 * the firmware's telemetry/mavlink_param.c (betaflight/betaflight#16127): MAVLink ids are limited to
 * 16 characters, so the firmware gives its settings short names. The CLI fallback uses this table to
 * reach the same settings over MSP on firmware without the parameter protocol.
 */
export const MAVLINK_PARAM_CLI_NAMES = {
    GCS_SYSID: "mavlink_gcs_sysid",
    GCS_FS_TIMEOUT: "mavlink_gcs_fs_timeout",
    GCS_FS_ACTION: "mavlink_gcs_fs_action",
    AP_MAX_VEL: "ap_max_velocity",
    AP_MAX_ANGLE: "ap_max_angle",
    AP_HOVER_THR: "ap_hover_throttle",
    AP_LAND_ALT: "ap_landing_altitude_m",
    AP_LAND_RATE: "ap_landing_descent_rate",
    AP_MIN_NAV_ALT: "ap_min_nav_altitude_m",
    AP_YAW_MODE: "ap_yaw_mode",
    AP_RX_LOSS: "ap_rx_loss_policy",
    AP_MAX_DIST: "ap_max_distance_from_home",
    AP_FENCE_ACTION: "ap_geofence_action",
    WP_RADIUS: "ap_waypoint_arrival_radius",
    WP_HOLD_RADIUS: "ap_waypoint_hold_radius",
    WP_ORBIT_RADIUS: "ap_hold_orbit_radius",
    SR_EXT_STAT: "mavlink_ext_status_rate",
    SR_RC_CHAN: "mavlink_rc_chan_rate",
    SR_POS: "mavlink_pos_rate",
    SR_EXTRA1: "mavlink_extra1_rate",
    SR_EXTRA2: "mavlink_extra2_rate",
    SR_EXTRA3: "mavlink_extra3_rate",
} as const satisfies Record<string, string>;
