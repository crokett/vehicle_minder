/**
 * Vehicle Minder — Custom Lovelace Panel
 *
 * Layout mirrors the Appliances UI pattern from the reference screenshots:
 *   - Fleet view: full-width list of vehicles with action buttons
 *   - Detail view: sidebar list + main pane with tabs (Service Records / Maintenance)
 */

/*
const DOMAIN = "vehicle_minder";

const MAINTENANCE_ITEMS = [
  "Oil Change",
  "Tire Rotation",
  "Air Filter",
  "Cabin Air Filter",
  "Brake Pads",
  "Brake Fluid",
  "Coolant",
  "Transmission Fluid",
  "Spark Plugs",
  "Battery",
  "Serpentine Belt",
  "Other",
];
*/

import { DOMAIN, MAINTENANCE_ITEMS, ICON } from "./constants.js";
// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function fmt(n) {
  return n != null ? Number(n).toLocaleString() : "—";
}

function fmtDate(d) {
  if (!d) return "—";
  const dt = new Date(d);
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function lastServicedDate(vehicle, itemName) {
  const records = Object.values(vehicle.service_records || {});
  const matches = records
    .filter((r) => r.service_type && r.service_type.toLowerCase() === itemName.toLowerCase())
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  return matches.length ? matches[0].date : null;
}

function lastServicedInterval(vehicle,itemName) {

  const records = Object.values(vehicle.service_records || {});
  const matches = records
    .filter((r) => r.service_type && r.service_type.toLowerCase() === itemName.toLowerCase())
    .sort((a, b) => new Date(b.date) - new Date(a.date));
    return matches.length && matches[0].mileage != null
      ? matches[0].mileage
      : "-";

}

// Find the pre-computed status entry for a maintenance item by name.
// Falls back to a simple local calculation if maintenance_status is absent
// (e.g. before the sensor attribute propagates).
function getItemStatus(vehicle, itemName) {
  const statuses = vehicle.maintenance_status || [];
  return statuses.find((s) => s.name.toLowerCase() === itemName.toLowerCase()) || null;
}

function fmtOverdueBy(status, distanceLabelAbrv) {
  if (!status || status.not_tracked || !status.overdue) return null;
  const type = status.interval_type;
  const by = status.overdue_by;
  if (type === "distance") return `${fmt(by)} ${distanceLabelAbrv} overdue`;
  if (type === "hours")    return `${fmt(by)} hrs overdue`;
  if (type === "months")   return `${by} day${by !== 1 ? "s" : ""} overdue`;
  return "overdue";
}

function fmtDueSoonBy(status, distanceLabelAbrv){
  //if (!status || status.due_soon) return null;
  if (!status || status.not_tracked || !status.due_soon) return null;
  const type = status.interval_type;
  const remain = status.remaining;
  if (type === "distance") return `Due in: ${fmt(remain)} ${distanceLabelAbrv}`;
  if (type === "hours")    return `Due in: ${fmt(remain)} hrs overdue`;
  if (type === "months")   return `Due in: ${remain} day${remain !== 1 ? "s" : ""}`;
  return "due soon"
}
// ---------------------------------------------------------------------------
// Styles — uses HA CSS variables so it blends with any theme
// ---------------------------------------------------------------------------
let STYLES = "";
let stylesLoaded = false;
let stylesFailed = false;

const stylesPromise = fetch("/vehicle_minder_assets/panel.css")
  .then(response => {
    if (!response.ok) throw new Error(`Failed to load panel.css: ${response.status}`);
    return response.text();
  })
  .then(css => {
    STYLES = css;
    stylesLoaded = true;
  })
  .catch(error => {
    console.error("Vehicle Minder: Failed to load styles", error);
    stylesFailed = true;
  });

// ---------------------------------------------------------------------------
// Main panel element
// ---------------------------------------------------------------------------

class VehicleMinderPanel extends HTMLElement {

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._useHours = false;
    this._hass = null;
    this._view = "fleet"; // "fleet" | "detail"
    this._selectedId = null;
    this._activeTab = "service";
    this._search = "";
    this._modal = null; // "add_vehicle" | "add_service" | "add_maintenance" | "update_mileage"
    this._fleet = {};
  }


set hass(hass) {
  this._hass = hass;

  // Load configuration once.
  if (!this._configLoaded) {
    this._configLoaded = true;

    hass.callWS({
      type: "vehicle_minder/get_config",
    })
      .then((result) => {
        this._distanceUnit = result.distance_unit;

        this._distanceLabel =
          this._distanceUnit === "km" ? "Kilometers" : "Miles";

        this._distanceLabelAbrv =
          this._distanceUnit === "km" ? "km" : "mi";

        this._syncFleet();
        this._render();
      })
      .catch((err) => {
        this._configLoaded = false;
        console.error("WebSocket error:", err);
      });

    return;
  }

  this._syncFleet();

  // Preserve unsaved form values while a modal is open.
  if (!this._modal) {
    this._render();
  }
}

  // Pull vehicle data from sensor state attributes
  _syncFleet() {
    if (!this._hass) return;
    const fleet = {};
    for (const [entityId, state] of Object.entries(this._hass.states)) {
      if (!entityId.startsWith(`sensor.${DOMAIN}_`) && !entityId.startsWith(`sensor.`)) continue;
      const attrs = state.attributes || {};
     //  const isHoursTracked = Boolean(attrs.use_hours);

      if (!attrs.vehicle_id) continue;
      fleet[attrs.vehicle_id] = {
        vehicle_id: attrs.vehicle_id,
        name: attrs.friendly_name || entityId,
        make: attrs.make || "",
        model: attrs.model || "",
        year: attrs.year || "",
        vehicle_type: attrs.vehicle_type || "Car",
        vin: attrs.vin || null,
        current_mileage: Number(state.state) || attrs.current_mileage || 0,
        current_hours: attrs.current_hours || 0,
        use_hours: Boolean(state.attributes.use_hours),
        overdue_count: attrs.overdue_count || 0,
        maintenance_status: attrs.maintenance_status || [],
        maintenance_items: this._indexById(attrs.maintenance_items || [], "item_id"),
        service_records: this._indexById(attrs.service_records || [], "record_id"),
      };
    }
    this._fleet = fleet;
    // If selected vehicle was deleted, go back to fleet
    if (this._selectedId && !fleet[this._selectedId]) {
      this._view = "fleet";
      this._selectedId = null;
    }
  }

  _indexById(arr, key) {
    if (Array.isArray(arr)) {
      return arr.reduce((acc, item) => { acc[item[key]] = item; return acc; }, {});
    }
    return arr || {};
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

_render() {
    const root = this.shadowRoot;

    // If styles are still loading, render once without them and queue a re-render
    if (!stylesLoaded && !stylesFailed) {
      root.innerHTML = `<style></style>${this._renderToolbar()}${this._renderBody()}${this._renderModal()}`;
      this._bindEvents();

      stylesPromise.then(() => {
        if (stylesLoaded) {
          this._render(); // Re-render automatically once CSS arrives
        }
      });
      return;
    }

    // Normal render with fully loaded styles (or fallback if it failed)
    root.innerHTML = `<style>${STYLES}</style>${this._renderToolbar()}${this._renderBody()}${this._renderModal()}`;
    this._bindEvents();
  }
  _renderToolbar() {
    return `
      <div class="toolbar">

        <img class="logo" src="/vehicle_minder_static/icon.png" alt="VM">

      
        <h1>Vehicle Minder</h1>
        <button class="btn btn-primary" data-action="open-modal" data-modal="add_vehicle">
          ${ICON.plus} Add Vehicle
        </button>
      </div>`;
  }

  _renderBody() {
    if (this._view === "detail" && this._selectedId) {
      return this._renderDetailView();
    }
    return this._renderFleetView();
  }

  // ── Fleet view ─────────────────────────────────────────────────────────────

  _renderFleetView() {
    const vehicles = Object.values(this._fleet).filter((v) => {
      if (!this._search) return true;
      const q = this._search.toLowerCase();
      return (
        v.name.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        v.model.toLowerCase().includes(q) ||
        String(v.year).includes(q)
      );
    });

    const rows = vehicles.length
      ? vehicles.map((v) => this._renderVehicleRow(v)).join("")
      : `<div class="empty-state">
          ${ICON.car.replace('width="20" height="20"', 'width="48" height="48"')}
          No vehicles yet. Click <strong>Add Vehicle</strong> to get started.
        </div>`;

    return `
      <div class="fleet-view">
        <div class="fleet-controls">
          <input class="search-box" type="search" placeholder="Search vehicles…" value="${this._escape(this._search)}" data-action="search">
        </div>
        <div class="vehicle-list">${rows}</div>
      </div>`;
  }

_renderVehicleRow(v) {
    const sub = [v.year, v.make, v.model, v.vehicle_type].filter(Boolean).join(" ");
    // Check if this vehicle has any overdue items
    const hasOverdue = v.maintenance_items 
    ? Object.values(v.maintenance_items).some((item) => {
        const status = getItemStatus(v, item.name);
        return status && status.overdue;
      }) 
    : false;
     
    const hasDueSoon =  v.maintenance_items 
    ? Object.values(v.maintenance_items).some((item) => {
        const status = getItemStatus(v, item.name);
        return status && status.due_soon
      }) 
    : false;

    const overdueBadge = hasOverdue 
    ? `<span class="status-chip status-chip--overdue" style="margin-left: 8px; font-size: 0.8em;">Overdue Maintenance</span>` 
    : '';
     
    const dueSoonBadge = hasDueSoon 
    ? `<span class="status-chip status-chip--due-soon" style="margin-left: 8px; font-size: 0.8em;">Maintenance Due Soon</span>` 
    : '';

    // PURE BOOLEAN CHECK ONLY
    const usesHours = v.use_hours === true;
    
    const metricValue = usesHours ? `${v.current_hours || 0} hrs` : `${fmt(v.current_mileage || 0)} ${this._distanceLabelAbrv}`;
    const modalTarget = usesHours ? "update_hours" : "update_mileage";
    const titleText = usesHours ? "Update hours" : "Update mileage";
    
    const maintCount = Object.keys(v.maintenance_items || {}).length;
    const svcCount = Object.keys(v.service_records || {}).length;
    const overdueWarning = (v.overdue_count || 0) > 0;
  
   // style vehicle row in fleet view
return `
  <div class="vehicle-row${hasOverdue ? " overdue" : ""}" data-action="select-vehicle" data-id="${v.vehicle_id}">
    <div class="vehicle-info">
      <!-- Flex container keeps name and badge on the same line, vertically centered -->
      <div class="vehicle-name" style="display: flex; align-items: center; flex-wrap: wrap;">
        ${this._escape(v.name)}
        ${overdueBadge}
        ${dueSoonBadge}
      </div>
      <div class="vehicle-sub">${this._escape(sub)}</div>
    </div>
    
    <div class="vehicle-actions" data-stop-propagation="1">
      <span class="vehicle-badge" data-action="open-modal" data-modal="${modalTarget}" data-id="${v.vehicle_id}" title="${titleText}">
        ${ICON.speedometer} ${metricValue}
      </span>
      <span class="vehicle-badge" data-action="open-modal" data-modal="add_maintenance" data-id="${v.vehicle_id}" title="Add maintenance item">
        ${ICON.wrench} ${maintCount} item${maintCount !== 1 ? "s" : ""}
      </span>
      <span class="vehicle-badge" data-action="open-modal" data-modal="add_service" data-id="${v.vehicle_id}" title="Add service record">
        ${ICON.history} ${svcCount} record${svcCount !== 1 ? "s" : ""}
      </span>
    </div>
  </div>
`;
  }

  // ── Detail view ────────────────────────────────────────────────────────────

_renderDetailView() {
    const vehicle = this._fleet[this._selectedId];
    if (!vehicle) return this._renderFleetView();

    // Check if the currently active vehicle has any overdue items
    const hasOverdueItems = vehicle.maintenance_items ? Object.values(vehicle.maintenance_items).some((item) => {
      const status = getItemStatus(vehicle, item.name);
      return status && status.overdue;
    }) : false;
    
    const hasDueSoonItems = vehicle.maintenance_items ? Object.values(vehicle.maintenance_items).some((item) => {
      const status = getItemStatus(vehicle, item.name);
      return status && status.due_soon;
    }) : false;

    const sidebarItems = Object.values(this._fleet)
      .map((v) => {
        const sub = [v.year, v.make, v.model].filter(Boolean).join(" ");
        const active = v.vehicle_id === this._selectedId ? " active" : "";
        
        // Check if this sidebar vehicle has any overdue items
        const vHasOverdue = v.maintenance_items ? Object.values(v.maintenance_items).some((item) => {
          const status = getItemStatus(v, item.name);
          return status && status.overdue;
        }) : false;

        const vHasDueSoon = v.maintenance_items ? Object.values(v.maintenance_items).some((item) => {
          const status = getItemStatus(v, item.name);
          return status && status.due_soon;
        }) : false;

        const overDueSidebarBadge = vHasOverdue 
          ? `<ha-icon icon="mdi:alert-circle" style="color: var(--error-color, #db4437); width: 16px; height: 16px;  flex-shrink: 0;"></ha-icon>` 
          : '';

        const dueSoonSidebarBadge = vHasDueSoon
        ? `<ha-icon icon="mdi:alert-circle" style="color: var(--warning-color,  #ebda18); width: 16px; height: 16px;  flex-shrink: 0;"></ha-icon>` 
          : '';

        return `
          <div class="sidebar-item${active}" data-action="select-vehicle" data-id="${v.vehicle_id}" style="display: flex; align-items: center;">
            <div style="overflow: hidden;">
              <div class="sidebar-item-name">${this._escape(v.name)}</div>
              <div class="sidebar-item-sub">${this._escape(sub)}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 4px; margin-left: auto;">
              
              ${overDueSidebarBadge}
              ${dueSoonSidebarBadge}
            </div>
          </div>`;
      })
      .join("");

    const tabContent =
      this._activeTab === "service"
        ? this._renderServiceTab(vehicle)
        : this._renderMaintenanceTab(vehicle);

    const sub = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ");
    
    // STRICT BOOLEAN CHECK: Only true if use_hours is explicitly true
    const usesHours = !!vehicle.use_hours;
    
    const metricDisplay = usesHours 
      ? `${vehicle.current_hours || 0} hrs` 
      : `${fmt(vehicle.current_mileage || 0)} ${this._distanceLabelAbrv}`;
    
      // check for overdue maintenance items, return either nothing or overdue items
    const overDueHeaderBadge = hasOverdueItems 
      ? `<span class="status-chip status-chip--overdue" style="margin-left: 12px; font-size: 0.85em; display: inline-flex; align-items: center; gap: 4px;">${ICON.warning} Overdue Maintenance</span>` 
      : '';
    
    const dueSoonHeaderBadge = hasDueSoonItems
      ? `<span class="status-chip status-chip--due-soon" style="margin-left: 12px; font-size: 0.85em; display: inline-flex; align-items: center; gap: 4px;">${ICON.warning} Maintenance Due Soon</span>` 
      : '';

    return `
      <div class="detail-view">
        <div class="sidebar">
          <div class="sidebar-header">
            <button class="sidebar-back" data-action="back">
              ${ICON.back} Back
            </button>
          </div>
          <div class="sidebar-list">${sidebarItems}</div>
          <div class="sidebar-footer">
            <button class="btn btn-primary" style="width:100%;justify-content:center" data-action="open-modal" data-modal="add_vehicle">
              ${ICON.plus} Add Vehicle
            </button>
          </div>
        </div>
        <div class="main-pane">
          <div class="main-header">
            <div class="main-title" style="display: flex; align-items: center; flex-wrap: wrap;">
              ${this._escape(vehicle.name)}
              ${overDueHeaderBadge}
              ${dueSoonHeaderBadge}
            </div>
            <div class="main-sub">${this._escape(sub)}${vehicle.vin ? ` · VIN: ${vehicle.vin}` : ""} · ${metricDisplay}</div>
            <div class="main-actions">
              <button class="btn btn-primary btn-sm" data-action="open-modal" data-modal="add_service" data-id="${vehicle.vehicle_id}">
                ${ICON.plus} Add Service Record
              </button>
              <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="add_maintenance" data-id="${vehicle.vehicle_id}">
                ${ICON.plus} Add Maintenance Item
              </button>
              
              <!-- Conditional Update Button -->
              ${usesHours ? `
                <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="update_hours" data-id="${vehicle.vehicle_id}">
                  ${ICON.speedometer || ''} Update Hours
                </button>
              ` : `
                <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="update_mileage" data-id="${vehicle.vehicle_id}">
                  ${ICON.speedometer || ''} Update ${this._distanceLabel}
                </button>
              `}

              <button class="btn btn-danger btn-sm" data-action="open-modal" data-modal="delete_vehicle" data-id="${vehicle.vehicle_id}" style="background-color: #dc3545; color: white;">
                Delete Vehicle
              </button>
            </div>
            <div class="tabs">
              <div class="tab${this._activeTab === "service" ? " active" : ""}" data-action="tab" data-tab="service">Service Records</div>
              <div class="tab${this._activeTab === "maintenance" ? " active" : ""}" data-action="tab" data-tab="maintenance">Maintenance Items</div>
            </div>
          </div>
          <div class="tab-content">${tabContent}</div>
        </div>
      </div>`;
  }
  
  _renderServiceTab(vehicle) {
    const useHours = vehicle.use_hours === true;
    const intervalLabel = useHours ? "Hours" : this._distanceLabel;
    const intervalLabelAbrv = useHours ? "Hrs" : this._distanceLabelAbrv;
    const records = Object.values(vehicle.service_records).sort(
      (a, b) => new Date(b.date) - new Date(a.date)
    );

    if (!records.length) {
      return `
        <div class="section-label">
          <span>SERVICE RECORDS</span>
         
          <button class="btn btn-primary btn-sm" data-action="open-modal" data-modal="add_service" data-id="${vehicle.vehicle_id}">${ICON.plus} Add Record</button>
        </div>
        <div class="info-box">${ICON.info} No service records yet. Click <strong>&nbsp;+ Add Service Record&nbsp;</strong> to log the first one.</div>`;
    }

    const rows = records
  .map(
    (r) => `
    <tr class="${this._selectedServiceRecordId === r.record_id ? "row-selected" : ""}">
      <td>
        <input
          type="radio"
          name="selected-service-record"
          data-action="select-service-record"
          data-record-id="${r.record_id}"
          value="${r.record_id}"
          ${this._selectedServiceRecordId === r.record_id ? "checked" : ""}
        >
      </td>
      <td>${fmtDate(r.date)}</td>
      <td>${this._escape(r.service_type)}</td>
      <td>${fmt(r.mileage)} ${intervalLabelAbrv}</td>
      <td>${this._fmtMoney(r.cost)}</td>
      <td style="color:var(--secondary-text-color)">${this._escape(r.notes || "")}</td>
    </tr>`
  )
  .join("");

    return `
      <div class="section-label">
        <span>SERVICE RECORDS</span>
        <div style="display: flex; gap: 8px; margin-left: auto;">
          <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="export_service_records" data-id="${vehicle.vehicle_id}">Export</button>
          <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="service_cost_total" data-id="${vehicle.vehicle_id}">Total Service Costs</button>
          <button class="btn btn-secondary btn-sm" data-action="open-modal" data-modal="update_service" data-id="${vehicle.vehicle_id}"
              data-record-id="${this._selectedServiceRecordId}"  ${!this._selectedServiceRecordId ? "disabled" : ""}> Update Service Record </button>
          <button class="btn btn-primary btn-sm" data-action="open-modal" data-modal="add_service" 
            data-id="${vehicle.vehicle_id}">${ICON.plus} Add Record</button>
        </div>
      </div>
      <table class="data-table">
        <thead><tr>
          <th>Select</th>
          <th>Date</th>
          <th>Service Type</th>
          <th>${intervalLabel}</th>
          <th>Cost</th>
          <th>Notes</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  _renderMaintenanceTab(vehicle) {
    const items = Object.values(vehicle.maintenance_items);

    if (!items.length) {
      return `
        <div class="section-label">
          <span>MAINTENANCE ITEMS</span>
          <button class="btn btn-primary btn-sm" data-action="open-modal" data-modal="add_maintenance" data-id="${vehicle.vehicle_id}">${ICON.plus} Add Item</button>
        </div>
        <div class="info-box">${ICON.info} No maintenance items yet. Click <strong>&nbsp;+ Add Maintenance Item&nbsp;</strong> to define what needs tracking.</div>`;
    }

    const rows = items
      .map((item) => {
        let interval;
        let intervalLabelAbrv = ""
        if (item.interval_distance){ interval = `Every ${fmt(item.interval_distance)} ${this._distanceLabelAbrv}`;
            intervalLabelAbrv = this._distanceLabelAbrv;
          }
        else if (item.interval_hours){ interval = `Every ${fmt(item.interval_hours)} hrs`;
              intervalLabelAbrv = "hrs"
        }
        else if (item.interval_months){ interval = `Every ${fmt(item.interval_months)} month${item.interval_months !== 1 ? "s" : ""}`;
               intervalLabelAbrv = "mos"
      }
        else interval = "—";

        const status = getItemStatus(vehicle, item.name);
        const lastDate = status ? status.last_service_date : lastServicedDate(vehicle, item.name);
        const lastInterval = lastServicedInterval(vehicle, item.name);
        const overdue = status && status.overdue;
        const due_soon = status && status.due_soon;
        const overdueLabel = overdue
        const due_soonLabel = due_soon
        

        status && status.overdue
          ? `<span class="status-chip status-chip--overdue">${ICON.warning} ${fmtOverdueBy(status, this._distanceLabelAbrv)}</span>`
          : status && status.due_soon
            ? `<span class="status-chip status-chip--due-soon">${ICON.warning} ${fmtDueSoonBy(status, this._distanceLabelAbrv)}</span>`
            : status && status.last_service_date
              ? `<span class="status-chip status-chip--ok">${ICON.check} OK</span>`
              : `<span class="status-chip status-chip--unknown">—</span>`;
          
          
      return `
      <tr class="${overdue ? "row-overdue" : due_soon ? "row-due-soon" : ""}">
        <td>${this._escape(item.name)}</td>
        <td>${interval}</td>
        <td>${lastDate ? fmtDate(lastDate) : '<span style="color:var(--secondary-text-color)">Never</span>'}</td>
        <td>${lastInterval} ${intervalLabelAbrv}</td>
        <td>${this._escape(item.due_soon_threshold)}</td>
      </tr>`;
      })
      .join("");

    return `
      <div class="section-label">
        <span>MAINTENANCE ITEMS</span>
        <button class="btn btn-primary btn-sm" data-action="open-modal" data-modal="add_maintenance" data-id="${vehicle.vehicle_id}">${ICON.plus} Add Item</button>
      </div>
      <table class="data-table">
        <thead><tr>
          <th>Item</th><th>Interval</th><th>Date Last Serviced</th><th>Interval Last Serviced</th><th>Threshold Due</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  // ── Modals ─────────────────────────────────────────────────────────────────

  _renderModal() {
    if (!this._modal) return "";
    const { type, vehicleId, recordId } = this._modal;
    switch (type) {
      case "add_vehicle":     return this._modalAddVehicle();
      case "add_service":     return this._modalAddService(vehicleId);
      case "update_service":  return this._modalUpdateServiceRecord(vehicleId, recordId);
      case "service_cost_total": 
        this._modal = { 
          type: "service_cost_total",
          vehicleId: vehicleId,
          action: "total_cost"
        }
      return this._modalServiceCostTotal(vehicleId, "Service Cost Total", "Calculate");
      case "export_service_records": 
       this._modal = { 
          type: "export_service_records",
          vehicleId: vehicleId,
          action: "export_csv"
        }
      return this._modalServiceCostTotal(vehicleId, "Export Service Records", "Export");
      case "add_maintenance": return this._modalAddMaintenance(vehicleId);
      case "update_mileage":  return this._modalUpdateMileage(vehicleId);
      case "update_hours":    return this._modalUpdateHours(vehicleId);
      case "delete_vehicle":  return this._modalDeleteVehicle(vehicleId);
      default: return "";
    }
  }

  _modalWrap(title, body, submitLabel = "Save") {

    const content = `
      <div class="modal-overlay" data-action="close-modal-overlay">
        <div class="modal">
          <div class="modal-header">
            <h2 class="modal-title">${title}</h2>
            <button class="modal-close" data-action="close-modal">${ICON.close}</button>
          </div>
          <div class="modal-body">${body}</div>
          <div class="modal-footer">
            <button class="btn btn-secondary" data-action="close-modal">Cancel</button>
            <button class="btn btn-primary" data-action="submit-modal">${submitLabel}</button>
          </div>
        </div>
      </div>`;

    return content;
  }

_modalAddVehicle() {
  const content = `<div class="form-group">
        <label class="form-label">Display Name *</label>
        <input class="form-input" id="vm-name" placeholder="e.g. Family SUV">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Make *</label>
          <input class="form-input" id="vm-make" placeholder="e.g. Honda">
        </div>
        <div class="form-group">
          <label class="form-label">Model *</label>
          <input class="form-input" id="vm-model" placeholder="e.g. Civic">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Year *</label>
          <input class="form-input" id="vm-year" type="number" placeholder="${new Date().getFullYear()}" min="1900" max="${new Date().getFullYear() + 2}">
        </div>
      </div>

      <!-- Metric Type Selection Toggle -->
      <div class="form-group" style="margin: 12px 0;">
        <label class="form-label">Tracking Metric *</label>
        <div class="metric-toggle-group" style="display: flex; gap: 20px; align-items: center; margin-top: 6px;">
          <label style="cursor: pointer; display: flex; align-items: center; gap: 6px;">
            <input type="radio" name="modalMetricType" value="mileage" checked class="modal-metric-radio" /> ${this._distanceLabel} (${this._distanceLabelAbrv})
          </label>
          <label style="cursor: pointer; display: flex; align-items: center; gap: 6px;">
            <input type="radio" name="modalMetricType" value="hours" class="modal-metric-radio" /> Hours (hrs)
          </label>
        </div>
      </div>

      <!-- Mileage Field (Visible by default) -->
      <div class="form-group" id="modal-mileage-wrap">
        <label class="form-label">Current ${this._distanceLabel}</label>
        <input class="form-input" id="vm-mileage" type="number" step="1" placeholder="0" min="1">
      </div>

      <!-- Hours Field (Hidden by default) -->
      <div class="form-group" id="modal-hours-wrap" style="display: none;">
        <label class="form-label">Current Hours</label>
        <input class="form-input" id="vm-hours" type="number" step="1" placeholder="0" min="1">
      </div>

      <div class="form-group">
        <label class="form-label">VIN (optional)</label>
        <input class="form-input" id="vm-vin" placeholder="17-character VIN" maxlength="17">
      </div>
      <div class="form-group">
        <label class="form-label">Vehicle Type *</label>
        <input class="form-input" id="vm-vehicle-type" placeholder="e.g. car, mower, boat" value="car">
      </div>`;

    return this._modalWrap(content, "Add Vehicle");
  }

  _modalAddService(vehicleId) {
    
    const vehicle = this._fleet[vehicleId];
    const currentValue = vehicle
      ? vehicle.use_hours
        ? vehicle.current_hours
        : vehicle.current_mileage
      : null;
    // Build options from existing maintenance items for convenience
    const items = vehicle ? Object.values(vehicle.maintenance_items) : [];
    const datalist = items.length
      ? `<datalist id="vm-service-types">${items.map((i) => `<option value="${this._escape(i.name)}">`).join("")}</datalist>`
      : "";
    const content = `${datalist}
                     <div class="form-row">
         <div class="form-group">
          <label class="form-label">Date *</label>
          <input class="form-input" id="vm-date" type="date" value="${new Date().toISOString().slice(0, 10)}">
        </div>
       <div class="form-group">
          <label class="form-label">${vehicle && vehicle.use_hours ? "Hours at Service (defaults to current vehicle hours)" :
                  `${this._distanceLabel} at Service (defaults to current vehicle ${this._distanceLabel}) `}</label>
          <input class="form-input" id="vm-svc-mileage" type="number" value="${currentValue ?? ""}" min="1">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Service Type *</label>
        <input class="form-input" id="vm-service-type" placeholder="e.g. Oil Change" list="vm-service-types">
        <span class="form-hint">Tip: matching a maintenance item name links it for "Last Serviced" tracking</span>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Cost (${this._currencySymbol()})</label>
          <input class="form-input" id="vm-cost" type="number" placeholder="0.00" min="0" step="0.01">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea class="form-textarea" id="vm-notes" placeholder="Any additional details…"></textarea>
      </div>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;

    return this._modalWrap("Add Service Record", content, "Save Record");
  }

 _modalAddMaintenance(vehicleId) {

  const maintenanceOptions = MAINTENANCE_ITEMS
  .map(item => `<option value="${item}">${item}</option>`)
  .join("");

   const showServiceMessage =
  this._modal?.fromAddService === true;
  const content = `${showServiceMessage ? `
    <div class="info-box">
      ${ICON.info}
      You have no maintenance items for this vehicle.
      Add a maintenance item before creating a service record. 
      Service records must be tied to a maintenance item.
    </div>
  ` : ""}
    <div class="form-group">
      <label class="form-label">Item Name *</label>
       <select class="form-input" id="vm-item-name">
      <option value="">Select a maintenance item</option>
      ${maintenanceOptions}
      </select>
    </div>

    <div class="form-group" id="vm-custom-maintenance-wrap" style="display:none;">
    <label class="form-label">Custom Maintenance Item</label>
    <input class="form-input" id="vm-custom-item-name"
           type="text" placeholder="Enter maintenance item">
  </div>

    <div class="form-group">
      <label class="form-label">Interval Type *</label>
      <div class="interval-toggle">
        <input type="radio" name="vm-interval-type" id="vm-int-dist" value="distance" checked>
        <label for="vm-int-dist">By ${this._distanceLabel}</label>
        <input type="radio" name="vm-interval-type" id="vm-int-hrs" value="hours">
        <label for="vm-int-hrs">By Hours</label>
        <input type="radio" name="vm-interval-type" id="vm-int-months" value="months">
        <label for="vm-int-months">By Months</label>
      </div>
    </div>
    <div class="form-group" id="vm-dist-group">
      <label class="form-label">Every (${this._distanceLabel}) *</label>
      <input class="form-input" id="vm-interval-distance" type="number" placeholder="5000" min="1">
    </div>
    <div class="form-group" id="vm-hrs-group" style="display:none">
      <label class="form-label">Every (hours) *</label>
      <input class="form-input" id="vm-interval-hours" type="number" placeholder="100" min="1">
    </div>
    <div class="form-group" id="vm-months-group" style="display:none">
      <label class="form-label">Every (months) *</label>
      <input class="form-input" id="vm-interval-months" type="number" placeholder="12" min="1">
    </div>
    <!-- FIXED: Removed style="display:none" and fixed missing quote on class -->
    <div class="form-group" id="due-soon-group">
      <label class="form-label">Upcoming Maintenance Warning Threshold</label>
      <label class="form-label" style="font-size:0.85em; opacity:0.8;">
        Measured in same interval selected above (e.g. if months is selected, enter months). Leave at 0 for no warning.
      </label>
      <input class="form-input" id="vm-due-soon-threshold" type="number" placeholder="0" min="0">
    </div>
    <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;

  return this._modalWrap("Add Maintenance Item", content, "Add Item");
}

_modalUpdateHours(vehicleId) {
    const vehicle = this._fleet[vehicleId];
    const currentHours = vehicle ? (vehicle.current_hours || 0) : 0;
    const content = ` <div class="form-group">
        <label class="form-label">Current Operating Hours *</label>
        <input class="form-input" id="vm-new-hours" type="number" step="0.1" value="${currentHours}" min="0">
      </div>
      <p style="font-size:.83rem;color:var(--secondary-text-color);margin:0">
        Current recorded hours: <strong>${currentHours} hrs</strong>
      </p>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;
    return this._modalWrap("Update Hours", content, "Update");
  }

  _modalUpdateMileage(vehicleId) {
    const vehicle = this._fleet[vehicleId];
    const current = vehicle ? vehicle.current_mileage : 0;
    const content = ` <div class="form-group">
        <label class="form-label">Current ${this._distanceLabel}*</label>
        <input class="form-input" id="vm-new-mileage" type="number" value="${current}" min="0">
      </div>
      <p style="font-size:.83rem;color:var(--secondary-text-color);margin:0">
        Current recorded ${this._distanceLabel}: <strong>${fmt(current)} ${this._distanceLabelAbrv}</strong>
      </p>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}"> `;

    return this._modalWrap(`Update Vehicle ${this._distanceLabel}`, content , "Update");
  }

  _modalUpdateServiceRecord(vehicleID, srID){
    const vehicle = this._fleet[vehicleID];
    const current_usage = vehicle.use_hours ? vehicle.current_hours : vehicle.current_mileage;
    const currentmiles = vehicle ? vehicle.current_mileage : 0;
    const usage_metric = vehicle.use_hours ? "Hours" : this._distanceLabel;
    const content = `<div class="form-group">
       <label class="form-label"> New ${usage_metric}</label>
        <input class="form-input" id="sr-new-usage" type="number" value="${current_usage}" min="0"></input>
      </div>
       <input type="hidden" id="vm-vehicle-id" value="${vehicleID}">
       <input type="hidden" id="vm-service-record-id" value="${srID}">`;

    return this._modalWrap(`Update Service Record`,content, "Update"
    );
  }

  _modalServiceCostTotal(vehicleId, title, buttonLabel) {
    const content = `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">From Date</label>
          <input class="form-input" id="vm-date-from" type="date">
        </div>
        <div class="form-group">
          <label class="form-label">To Date</label>
          <input class="form-input" id="vm-date-to" type="date">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Service Type contains</label>
        <input class="form-input" id="vm-sr-keyword" placeholder="e.g. Oil">
        <span class="form-hint">Leave any field blank to ignore that filter</span>
      </div>
      <div id="vm-cost-result" style="margin-top:12px;font-weight:600"></div>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;
    return this._modalWrap(title, content, buttonLabel);
  }
  /*
  _modalExportServicRecords(vehicleID){
     const content = `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">From Date</label>
          <input class="form-input" id="vm-date-from" type="date">
        </div>
        <div class="form-group">
          <label class="form-label">To Date</label>
          <input class="form-input" id="vm-date-to" type="date">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Service Type contains</label>
        <input class="form-input" id="vm-sr-keyword" placeholder="e.g. Oil">
        <span class="form-hint">Leave any field blank to ignore that filter</span>
      </div>
      <div id="vm-cost-result" style="margin-top:12px;font-weight:600"></div>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;
    return this._modalWrap("Total Service Costs", content, "Calculate");
  }*/

  _modalDeleteVehicle(vehicleId) {
    const vehicle = this._fleet[vehicleId];
    const name = vehicle ? vehicle.name : vehicleId;
    const content = `<p style="margin:0;line-height:1.6">
        Are you sure you want to delete <strong>${this._escape(name)}</strong>?
      </p>
      <p style="margin:8px 0 0;font-size:.85rem;color:var(--error-color,#db4437)">
        This will permanently remove the vehicle and all its service records
        and maintenance items. This cannot be undone.
      </p>
      <input type="hidden" id="vm-vehicle-id" value="${vehicleId}">`;
    return this._modalWrap("Delete Vehicle", content, "Delete");
  }

  // ── Event binding ──────────────────────────────────────────────────────────

  _bindEvents() {
    // check for already bound events:
     if (this._eventsBound) return;
       this._eventsBound = true;

    const root = this.shadowRoot;
    // Listen for changes on the metric radio buttons to toggle visibility
    root.addEventListener("change", (e) => {
      if (e.target.classList.contains("modal-metric-radio")) {
        const isHours = e.target.value === "hours";
        this._useHours = isHours; // Update instance state
        
        const mileageWrap = root.getElementById("modal-mileage-wrap");
        const hoursWrap = root.getElementById("modal-hours-wrap");
        if (mileageWrap && hoursWrap) {
          mileageWrap.style.display = isHours ? "none" : "block";
          hoursWrap.style.display = isHours ? "block" : "none";
        }
      }
      // Handle service-record selection
      if (e.target.dataset.action === "select-service-record") {
          this._selectedServiceRecordId = e.target.value;
        this._render();
      }

      //handle maintenance item "other" selection
      if (e.target.id === "vm-item-name") {
      const customWrap = root.getElementById("vm-custom-maintenance-wrap");

      if (customWrap) {
      customWrap.style.display =
      e.target.value === "Other" ? "block" : "none";
      }}
    });

    root.addEventListener("click", (e) => {
      const el = e.target.closest("[data-action]");
      if (!el) return;
      // alert("Action clicked: " + el.dataset.action);
      // Prevent vehicle row click when clicking action badges
      if (e.target.closest("[data-stop-propagation]")) {
        e.stopPropagation();
      }

      const action = el.dataset.action;
      const id = el.dataset.id;
      switch (action) {
        case "select-vehicle":
          this._selectedId = id;
          this._view = "detail";
          this._render();
          break;
        case "back":
          this._view = "fleet";
          this._selectedId = null;
          this._render();
          break;
        case "tab":
          this._activeTab = el.dataset.tab;
          this._render();
          break;

        case "open-modal":
         const modalType = el.dataset.modal;

            this._modal = {
              type: modalType,
              vehicleId: id,
              ...(el.dataset.recordId ? { recordId: el.dataset.recordId } : {}),
            };
          // check for no maintenace items while adding a service record
          // service record must be tied to maintenace item
          if (modalType === "add_service") {
          const vehicle = this._fleet[id];
          const items = vehicle
             ? Object.values(vehicle.maintenance_items || {})
            : [];

        if (items.length === 0) {
           this._modal = { type: "add_maintenance", vehicleId: id,  fromAddService: true,};
           this._render();
           break;
          }
        }
          this._render();
          break;
        

        case "close-modal":
          this._modal = null;
          this._render();
          break;
        case "close-modal-overlay":
          if (e.target === el) { this._modal = null; this._render(); }
          break;
        case "submit-modal":
          this._submitModal();
          break;
      }
    });

    // Interval type toggle in add-maintenance modal
    root.addEventListener("change", (e) => {
      if (e.target.name === "vm-interval-type") {
        const dist   = root.getElementById("vm-dist-group");
        const hrs    = root.getElementById("vm-hrs-group");
        const months = root.getElementById("vm-months-group");
        if (dist) dist.style.display   = e.target.value === "distance" ? "" : "none";
        if (hrs)  hrs.style.display    = e.target.value === "hours"    ? "" : "none";
        if (months) months.style.display = e.target.value === "months" ? "" : "none";
      }
    });

    // Search input
    const searchEl = root.querySelector("[data-action=search]");
    if (searchEl) {
      searchEl.addEventListener("input", (e) => {
        this._search = e.target.value;
        this._render();
      });
    }
  }

  // filter service records
  _filterServiceRecords(vehicleId, from, to, keyword) {
    const vehicle = this._fleet[vehicleId];

    if (from && to && from > to) {
        alert("From Date must be on or before To Date.");
        return null;
    }

    return Object.values(vehicle?.service_records || {}).filter((r) => {
        const d = String(r.date || "").slice(0, 10);

        return (!from || d >= from)
            && (!to || d <= to)
            && (!keyword || String(r.service_type || "").toLowerCase().includes(keyword));
    });
}


  // ── Service calls ──────────────────────────────────────────────────────────
  _submitModal() {
    if (!this._modal) return;
    const { type } = this._modal;
    const root = this.shadowRoot;

    const val = (id) => { const el = root.getElementById(id); return el ? el.value.trim() : ""; };

    try {
      
      switch (type) {
        
        case "service_cost_total":
        case "export_service_records": {
          const vehicle = this._fleet[val("vm-vehicle-id")];
          const vehicleID = vehicle.vehicle_id;
          const from = val("vm-date-from");
          const to = val("vm-date-to");
          const keyword = val("vm-sr-keyword").toLowerCase();
      
          if (from && to && from > to) { alert("From Date must be on or before To Date."); return; }
          
          const matches = this._filterServiceRecords(vehicleID, from, to, keyword);

         /* const matches = Object.values(vehicle?.service_records || {}).filter((r) => {
            const d = String(r.date || "").slice(0, 10);
            return (!from || d >= from)
              && (!to || d <= to)
              && (!keyword || String(r.service_type || "").toLowerCase().includes(keyword));
          });*/
          
          if (matches === null) return;
         if (this._modal.action === "total_cost") {
            const total = matches.reduce(
            (sum, r) => sum + (Number(r.cost) || 0), 0
           );

             const resultEl = root.getElementById("vm-cost-result");

             if (resultEl) {
                 resultEl.textContent =
                `${matches.length} record${matches.length === 1 ? "" : "s"} — Total: ${this._fmtMoney(total)}`;
              }
             return;
          }

          if (this._modal.action === "export_csv") {
           this._exportServiceRecords(vehicle, matches);
          return;
        }
         break;

        }
        case "add_vehicle": {
          const name = val("vm-name");
          const make = val("vm-make");
          const model = val("vm-model");
          const year = parseInt(val("vm-year"), 10);
          const vin = val("vm-vin");
          const vehicleType = val("vm-vehicle-type");
          if (!name || !make || !model || !year) { alert("Please fill in all required fields."); return; }
          
          // Directly inspect the radio button state at submission time
          const selectedRadio = root.querySelector('input[name="modalMetricType"]:checked');
          const useHours = selectedRadio ? selectedRadio.value === "hours" : false;

          const mileage = root.getElementById("vm-mileage")?.value;
          const hours = root.getElementById("vm-hours")?.value;

          // Validate the usage metric that applies to this vehicle.
        
          if (useHours) {
         if (hours === "" || hours == null || !Number.isFinite(Number(hours)) || Number(hours) <= 0) {
            console.count("Hours validation alert");
            alert("Hours must be greater than zero.");
            return;
         }
         } else {
          if (mileage === "" || mileage == null || !Number.isFinite(Number(mileage)) || Number(mileage) <= 0) {
              console.count("Miles validation alert");
              alert("Mileage must be greater than zero.");
              return;
          }
          }
        



// Construct the payload for the applicable usage metric.
const usageMetric = useHours
  ? { current_hours: parseFloat(hours) }
  : { current_mileage: parseInt(mileage, 10) };
          this._callService("add_vehicle", {
            name, make, model, year,
            vehicle_type: vehicleType,
            use_hours: useHours,
            ...(vin ? { vin } : {}),
            ...usageMetric,
          });
          break;
        }
        
        case "add_service": {
        const usageValue = val("vm-svc-mileage");

          if (
            usageValue === "" ||
            usageValue == null ||
            !Number.isFinite(Number(usageValue)) ||
            Number(usageValue) <= 0
          ) {
            alert("Service hours or mileage must be greater than zero.");
            return;
          }
            
          const vehicle_id = val("vm-vehicle-id");
          const date = val("vm-date");
          
          const service_type = val("vm-service-type");
          const cost = parseFloat(val("vm-cost") || "0");
          const notes = val("vm-notes");
          if (!date || !service_type) { alert("Please fill in all required fields."); return; }
          this._callService("add_service_record", { vehicle_id, date,   mileage: Number(usageValue), service_type, cost, notes });
          break;
        }
        case "add_maintenance": {
          const vehicle_id = val("vm-vehicle-id");
          const name = val("vm-item-name");
          const customName = val("vm-custom-item-name")
          const maintenanceName = name === "Other"
               ? customName.trim()
                : name;

          const typeEl = root.querySelector("input[name=vm-interval-type]:checked");
          const intervalType = typeEl ? typeEl.value : "distance";

          // default empty threshold value to 0
          const rawThreshold = val("vm-due-soon-threshold");
          const due_soon_threshold = rawThreshold !== "" ? parseFloat(rawThreshold) : 0;

          // validate threshold is non-negative and a number
          if (isNaN(due_soon_threshold) || due_soon_threshold < 0) {
            alert("Please enter a valid warning threshold (0 or greater).");
            return;
          }

          if (!maintenanceName) { alert("Please enter an item name."); return; }
          const serviceData = { vehicle_id,
                                maintenanceName,
                                due_soon_threshold // send to backend
                              };
          if (intervalType === "distance") {
            const d = parseInt(val("vm-interval-distance"), 10);
            if (!d) { alert("Please enter a valid mileage interval."); return; }
            serviceData.interval_distance = d;
          } else if (intervalType === "hours") {
            const h = parseInt(val("vm-interval-hours"), 10);
            if (!h) { alert("Please enter a valid hours interval."); return; }
            serviceData.interval_hours = h;
          } else if (intervalType === "months") {
            const m = parseInt(val("vm-interval-months"), 10);
            if (!m) { alert("Please enter a valid months interval."); return; }
            serviceData.interval_months = m;
          }
          this._callService("add_maintenance_item", serviceData);
          break;
        }

        case "update_hours": {
          const vehicle_id = val("vm-vehicle-id");
          const hours = parseFloat(val("vm-new-hours"), 10);
          if (isNaN(hours)) { alert("Please enter a valid number of hours."); return; }
          this._callService("set_hours", { vehicle_id, current_hours: hours});
          break;
        }

        case "update_mileage": {

          const vehicle_id = val("vm-vehicle-id");
          const mileage = parseInt(val("vm-new-mileage"), 10);
          const vehicle = this._fleet[vehicle_id];
          
          const usage_metric = vehicle.use_hours ? "Hours" : this._distanceLabel;
          if (isNaN(mileage)) { alert("Please enter a valid mileage."); return; }
          this._callService("set_mileage", { vehicle_id, mileage });
          break;
        }

        case "update_service": {
          const vehicle_id = val("vm-vehicle-id");
          const vehicle = this._fleet[vehicle_id];
          const current_usage = vehicle.use_hours ? vehicle.current_hours : vehicle.current_mileage;
          const current = vehicle.current_mileage;
          const record_id = val("vm-service-record-id");
          const usage = parseInt(val("sr-new-usage"), 10);
          const usage_metric = vehicle.use_hours ? "Hours" : this._distanceLabel;
 
          if (isNaN(usage) || usage <= 0) {
             alert("Please enter a valid usage metric - mileage or hours.");
            return;
            }
          
          if (usage > current_usage) {

               const updateVehicle = confirm(
              `Service Record ${usage_metric} exceeds the vehicle's current reading. Would you like to update the vehicle's current reading?`
               );

              if (updateVehicle) {
                this._modal = {
                      type: "update_mileage",
                      vehicleId: vehicle_id
                      };
                  this._render();
              }
               return;
          }

         
          this._callService("update_service_record", {
           vehicle_id,
          record_id,
          usage
           });
          break;
        }

        case "delete_vehicle": {
          const vehicle_id = val("vm-vehicle-id");
          this._callService("delete_vehicle", { vehicle_id });
          // Return to fleet view — the vehicle is gone
          this._view = "fleet";
          this._selectedId = null;
          break;
        }
      }
    } catch (err) {
      console.error("[VehicleMinder]", err);
      alert(`Error: ${err.message}`);
      return;
    }

    this._modal = null;
    this._render();
  }

 _callService(service, data) {
  if (!this._hass) return;

  this._hass.callService(DOMAIN, service, data).catch((err) => {
    console.error(`[VehicleMinder] callService ${service} failed:`, err);

    alert(err.message || "The service call failed. Please try again.");
  });
}

    // export service records
 _exportServiceRecords(vehicle, matches) {
  const vehicleName = `${vehicle.name}_${vehicle.make}_${vehicle.model}`
          .replace(/[^a-z0-9_-]/gi, "_");
  const filename = `${vehicleName}_Service_Records.csv`;

    
    const headers = [
        "Date",
        "Service",
        "Mileage",
        "Cost",
        "Notes"
    ];

    const rows = matches.map(r => [
        r.date,
        r.service_type,
        r.mileage,
        r.cost,
        r.notes
    ]);

    const csv = [
        headers,
        ...rows
    ].map(row =>
        row.map(value =>
            `"${String(value ?? "").replace(/"/g, '""')}"`
        ).join(",")
    ).join("\r\n");

    const blob = new Blob([csv], {
        type: "text/csv;charset=utf-8;"
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;
    link.click();

    URL.revokeObjectURL(url);
}


  // Format an amount using the Home Assistant configured currency and language.
  _fmtMoney(amount) {
    const n = Number(amount) || 0;
    try {
      return new Intl.NumberFormat(this._hass?.locale?.language, {
        style: "currency",
        currency: this._hass?.config?.currency || "USD",
      }).format(n);
    } catch (e) {
      return n.toFixed(2);
    }
  }

  _currencySymbol() {
    try {
      const parts = new Intl.NumberFormat(this._hass?.locale?.language, {
        style: "currency",
        currency: this._hass?.config?.currency || "USD",
      }).formatToParts(0);
      return parts.find((p) => p.type === "currency")?.value || "$";
    } catch (e) {
      return "$";
    }
  }

  _escape(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}


customElements.define("vehicle-minder-panel", VehicleMinderPanel);
