'use strict';

const fs = require('fs');
const path = require('path');
const util = require('util');
const mustache = require('mustache');
const puppeteer = require('puppeteer');
const inquirer = require('inquirer');
const axios = require('axios');
const moment = require('moment');
const config = require('../../config');
const log = require('../../logger');
const funcs = require('../../funcs');

const STYLE_STR = 'text-align: center; font-size: 7px; font-style: italic; font-family: Arial, Helvetica, sans-serif;'

function time_diff(from_date_str, to_date_str) {
  const from_date = new Date(from_date_str);
  const to_date = new Date(to_date_str);
  
  //log.debug(`from_date: ${from_date}`);
  //log.debug(`to_date: ${to_date}`);
  
  let diff_secs = Math.round((to_date.getTime() - from_date.getTime())/1000);
  
  //log.debug(`diff_secs: ${diff_secs}`);
  
  let days = Math.floor(diff_secs / (60*60*24));
  let hrs = Math.floor((diff_secs - 60*60*24*days) / (60*60));
  let mins = Math.floor((diff_secs - 60*60*24*days - 60*60*hrs) / 60);
  let secs = diff_secs - 60*60*24*days - 60*60*hrs - 60*mins;
  
  //log.debug(`${days} ${hrs} ${mins} ${secs}`);
  
  let diff_str = `${secs} secs`;
  if (mins > 0) diff_str = `${mins} mins ${diff_str}`;
  if (hrs > 0) diff_str = `${hrs} hrs ${diff_str}`;
  if (hrs > 0) diff_str = `${days} days ${diff_str}`;
  
  return diff_str;
}

function to_utc_doy(time) {
  return time ? moment.utc(time).format("YYYY-DDDDTHH:mm:ss") : "";
};

function change_as_run_status(status) {
  let updatedStatus = '';

  switch(status){
    case 'IDLE':
    case 'RUNNING':
    case 'PAUSED':
    case 'HALTED':
    case 'SUSPENDED':
      updatedStatus = `IN PROGRESS (${status})`;
      break;
    case 'CLOSED':
      updatedStatus = 'EXECUTION COMPLETE (CLOSED)';
      break;
    case 'IN_REVIEW':
      updatedStatus = 'EXECUTION APPROVED (IN_REVIEW)';
      break;
    case 'FINALIZED':
      updatedStatus = 'DATA REVIEW COMPLETE (FINALIZED)';
      break;
  }

  return updatedStatus;
}

function capitalize_first_chars(str){
  return str.split(' ').map(function(word,index){
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join(' ');
}

function to_lower_camel_case(str){
  return str.split(' ').map(function(word,index){
    // If it is the first word make sure to lowercase all the chars.
    if(index === 0) {
      return word.toLowerCase();
    }
    // If it is not the first word only upper case the first char and lowercase the rest.
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }).join('');
}

function to_kebob_case(str){
  return str.split(' ').join('-').split('_').join('-').toLowerCase();
}

function to_human_name(str) {
  if (str === null || str === undefined) {
    return '';
  }
  return capitalize_first_chars(str.replace(/_/g, ' '));
}

function get_actual_value(entry) {
  const val = entry.hasOwnProperty('actual_value') ? entry.actual_value : '';
  return val === null ? '' : val;
}

function to_str_value(val) {
  return (val === null || val === undefined) ? '' : val;
}

/**
 * 
 * @param {*} verification_condition 
 * @param {*} verification_values 
 * @param {*} verify_on VALUE or CHANGE
 */
function get_verification_expression(verify_on, verification_condition, verification_values) {
  let expression = 'Warning: not recognized condition';
  if (verification_condition === 'GREATER_THAN') {
    expression = `${verify_on} &gt; ${verification_values[0]}`;
  } else if (verification_condition === 'LESS_THAN') {
    expression = `${verify_on} &lt; ${verification_values[0]}`;
  } else if (verification_condition === 'GREATER_THAN_OR_EQUAL') {
    expression = `${verify_on} &ge; ${verification_values[0]}`;
  } else if (verification_condition === 'LESS_THAN_OR_EQUAL') {
    expression = `${verify_on} &le; ${verification_values[0]}`;
  } else if (verification_condition === 'EQUAL') {
    expression = `${verify_on} = ${verification_values[0]}`;
  } else if (verification_condition === 'NOT_EQUAL') {
    expression = `${verify_on} &#8800; ${verification_values[0]}`;
  } else if (verification_condition === 'RECORD') {
    expression = 'Record';
  } else if (verification_condition === 'NOT_PRESENT') {
    expression = `${verify_on} &#8716; ${verification_values[0]}`;
  } else if (verification_condition === 'CONTAINS') {
    expression = `${verify_on} &#8715; ${verification_values[0]}`;
  } else if (verification_condition === 'INCLUSIVE_RANGE') {
    expression = `${verification_values[0]} &le; ${verify_on} &le; ${verification_values[1]}`;
  } else if (verification_condition === 'EXCLUSIVE_RANGE') {
    expression = `${verification_values[0]} &lt; ${verify_on} &lt; ${verification_values[1]}`;
  }
  return expression;
}

/**
 * 
 * @param {*} verify_on VALUE or CHANGE
 * @param {*} dn_eu 
 * @param {*} dn 
 * @param {*} eu 
 * @param {*} actual_value 
 */
function get_eha_display_value(verify_on, dn_eu, dn, eu , actual_value) {

  if (verify_on === 'CHANGE') {
    if (dn_eu === 'DN') {
        return `Change: ${actual_value} (Value: ${dn})`;
    } else if (dn_eu === 'EU') {
        return `Change: ${actual_value} (Value: ${eu})`;
    } else {
        // this should not happen. Just in case.
        return `Change: ${actual_value}`;
    }
  } else {
    return actual_value;
  }
}

/**
 * 
 * @param {*} verify_on VALUE, CHANGE, or MEASURED
 * @param {*} min_value 
 * @param {*} max_value 
 * @param {*} unit 
 */
function get_range_expression(verify_on, min_value, max_value, unit) {
  let min = min_value === undefined ? '' : min_value.trim();
  let max = max_value === undefined ? '' : max_value.trim();
   
  if (min !== '' && max !== '') {
    return `${min}${get_unit_expression(unit)} &le; ${capitalize_first_chars(verify_on)} &le; ${max}${get_unit_expression(unit)}`;
  } else if (min !== '') {
    return `${min}${get_unit_expression(unit)} &le; ${capitalize_first_chars(verify_on)}`;
  } else if (max !== '') {
    return `${capitalize_first_chars(verify_on)} &le; ${max}${get_unit_expression(unit)}`;
  } else {
    return `Record`;
  }
}

function get_unit_expression(unit) {
  if (unit) {
    const unit_lower = unit.trim().toLowerCase();
    if (unit_lower === 'volt') {
      return 'V';
    } else if (unit_lower === 'milivolt') {
      return 'mV';
    } else if (unit_lower === 'ohm') {
      return '&#8486;';
    } else if (unit_lower === 'kiloohm') {
      return 'k&#8486;';
    } else if (unit_lower === 'megaohm') {
      return 'M&#8486;';
    } else {
      return unit_lower;
    }
  } else {
    return unit;
  }
}

/**
 * sanitize Froala HTML string that cannot be processed
 * 
 */
function sanitize_html_str(html_str) {
  // Example:  <table style="width: 100%; margin-left: calc(0%);">
  html_str = html_str.replace('calc(0%)', '0%');
  return html_str;
}


/**
 * convert relative url of embedded images to absolute paths in file server (or AWS S3)
 * 
 */
function update_image_src(html_str) {
  // Example:
  // <img data-fr-image-pasted="true" src="https://ingenium-psyche.jpl.nasa.gov/file_server/ingenium-media-prod-psyche/2020-06-04/9430d621-f564-49c1-8982-3d9dd45b6a83/Screen%20Shot%202020-06-04%20at%203.33.04%21PM.png" class="fr-fic fr-dii" style="width: 723px;">  
  html_str = html_str.split(`src="${config.ING_SERVER}/file_server/`).join('src="/file_server/');
  
  // Example:
  // <img src="/file_server/ingenium-media-prod-psyche/2019-03-14/f31f646f-3c5d-4b79-81c8-283ec1f9de4f/3552580946903.png" style="width: 300px;" class="fr-fic fr-dib">
  html_str = html_str.split(`src="/file_server/`).join(`src="${config.FILE_SERVER_API_HOST}/`);
  return html_str;
}


module.exports.to_pdf = async function to_pdf(html_content, pdf_header) {
  // Default ITAR export-control text. PDF_CUSTOM_FOOTER (if set) replaces just
  // this text block; the wrapping <div> and trailing page-number <p> are kept.
  const default_footer_text = `<p style="${STYLE_STR}">The technical data in this document is controlled under the U.S. Export Regulations; ` +
    `release to foreign persons may require an export authorization.</p>`;
    
  const footer_text = config.PDF_CUSTOM_FOOTER
    ? (config.PDF_CUSTOM_FOOTER.includes('style=')
        ? config.PDF_CUSTOM_FOOTER
        : `<p style="${STYLE_STR}">${config.PDF_CUSTOM_FOOTER}</p>`)
    : default_footer_text;
  const final_footer = `<div style="width: 100%">${footer_text}<p class="pageNumber" style="${STYLE_STR}"></p></div>`;

  // PDF_CUSTOM_HEADER (if set) is prepended as an extra top line above the
  // existing per-document header. If no inline CSS, add default styling.
  const final_header = config.PDF_CUSTOM_HEADER
    ? (config.PDF_CUSTOM_HEADER.includes('style=')
        ? `<div style="width: 100%">${config.PDF_CUSTOM_HEADER}</div>${pdf_header}`
        : `<div style="width: 100%"><p style="${STYLE_STR}">${config.PDF_CUSTOM_HEADER}</p></div>${pdf_header}`)
    : pdf_header;

    
  const t0 = new Date();
  const options = {
    headless: true,
    ignoreHTTPSErrors: true,
    dumpio: config.BROWSER_DEBUG,    // to optionally send browser activity logs to stdout
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--enable-logging',
      '--v=1',
      '--single-process', //Runs the renderer and plugins in the same process as the browser https://peter.sh/experiments/chromium-command-line-switches/#single-process
      '--no-zygote' //Disables the use of a zygote process for forking child processes. 
                    //Instead, child processes will be forked and exec'd directly. 
                    //Note that --no-sandbox should also be used together with this flag 
                    //because the sandbox needs the zygote to work. https://peter.sh/experiments/chromium-command-line-switches/#no-zygote
    ]
  };
  const browser = await puppeteer.launch(options);
  const t1 = new Date();
  log.debug(`Chromium was launched in ${(t1.getTime() - t0.getTime())/1000} seconds`);
  
  const page = await browser.newPage();
  const t2 = new Date();
  log.debug(`New page was opened in Chromium in ${(t2.getTime() - t1.getTime())/1000} seconds`);

  //Declaring pdf_buffer to use later for pdf generation
  let pdf_buffer;

  try {
    // See these articles on the use of networkidle2 option.
    // https://github.com/puppeteer/puppeteer/blob/v1.0.0/docs/api.md#pagegotourl-options
    // https://github.com/puppeteer/puppeteer/issues/
    // When an image of external source (for exampe: cae-jazz.jpl.nasa.gov) was embedded, networkidle0 took 2 mins before
    // returning. The image was not available anyhow since it required log-in.
    // - Switched to networkidle2 to avoid unnecessary delay. 
    // - Increased the timeout from the 30 secs default to 300 secs just in case.
    log.debug(`Loading HTML page. waitUntil: networkidle2. timeout (ms): ${config.HTML_TIMEOUT}`);
    await page.setContent(html_content, { waitUntil: 'networkidle2', timeout: config.HTML_TIMEOUT });
    
    const css_paths = [path.join(__dirname, 'css', 'froala_style.css'), path.join(__dirname, 'css', 'ingenium_report.css')];
    for (let i=0; i < css_paths.length; i++) {
      let css_path = css_paths[i];
      await page.addStyleTag({path: css_path});
    }  

    // Set viewport tall enough to include all chart containers so canvas renders properly
    // Cap at 16000px to avoid Chromium out-of-memory crashes on very long documents
    const bodyHeight = await page.evaluate(() => document.body.scrollHeight);
    await page.setViewport({ width: 800, height: Math.min(bodyHeight || 600, 16000) });

    // Inject ECharts and initialize charts
    const echarts_path = path.join(__dirname, '..', '..', 'node_modules', 'echarts', 'dist', 'echarts.min.js');
    if (fs.existsSync(echarts_path)) {
      await page.addScriptTag({path: echarts_path});
      await page.evaluate(() => {
        // DOY time conversion: "YYYY-DOYThh:mm:ss.SSSSSS" -> epoch ms
        function doyToEpochMs(doyStr) {
          if (!doyStr) return NaN;
          var parts = String(doyStr).split('T');
          var ymd = parts[0];
          var timeRaw = parts[1] || '00:00:00.000';
          if (!ymd) return NaN;
          var ydParts = ymd.split('-');
          var year = parseInt(ydParts[0], 10);
          var doy = parseInt(ydParts[1], 10);
          if (!year || !doy) return NaN;
          var base = new Date(Date.UTC(year, 0, 1));
          base.setUTCDate(doy);
          var timeParts = timeRaw.split(':');
          var h = parseInt(timeParts[0] || '0', 10);
          var m = parseInt(timeParts[1] || '0', 10);
          var sMs = (timeParts[2] || '0').split('.');
          var s = parseInt(sMs[0] || '0', 10);
          var frac = sMs[1] || '0';
          var ms = parseInt(frac.slice(0, 3).padEnd(3, '0'), 10) || 0;
          base.setUTCHours(h, m, s, ms);
          return base.getTime();
        }

        function toEpochMs(t) {
          if (typeof t === 'number' && isFinite(t)) return t;
          if (typeof t === 'string') {
            // DOY format: "YYYY-DOYThh:mm:ss..."
            if (/^\d{4}-\d{3}T/.test(t)) return doyToEpochMs(t);
            // Numeric string
            if (/^[0-9.]+$/.test(t)) return Number(t);
            // ISO string
            var parsed = Date.parse(t);
            if (isFinite(parsed)) return parsed;
          }
          return Number(t);
        }

        const chartContainers = document.querySelectorAll('[data-series-chart]');
        chartContainers.forEach((container, idx) => {
          const seriesName = container.getAttribute('data-series-name');
          const chartId = container.id;
          const scriptEl = document.querySelector('script[data-for="' + chartId + '"]');
          if (!scriptEl) return;
          const rawData = scriptEl.textContent;
          if (!rawData) return;
          try {
            const fileData = JSON.parse(rawData);
            const seriesOutput = fileData[seriesName] || Object.values(fileData)[0] || {};
            const isSclk = String(seriesOutput.timetype || '').toUpperCase() === 'SCLK';
            const allSeries = seriesOutput.series || [];

            const lineSeries = allSeries
              .filter(s => s.series_type === 'HORIZONTAL')
              .map(s => ({
                name: s.name,
                type: 'line',
                smooth: false,
                showSymbol: true,
                symbol: 'circle',
                symbolSize: 4,
                lineStyle: { width: 2, color: s.color },
                itemStyle: { color: s.color },
                data: s.data.map(([t, v]) => [isSclk ? Number(t) : toEpochMs(t), v])
              }));

            const legends = allSeries
              .filter(s => s.series_type === 'HORIZONTAL')
              .map(s => s.name);

            // Build vertical event mark lines
            const verticalSeries = allSeries.find(s => s.series_type === 'VERTICAL');
            let markLineSeries = null;
            if (verticalSeries && verticalSeries.data && verticalSeries.data.length > 0) {
              const allX = [];
              lineSeries.forEach(s => s.data.forEach(d => allX.push(d[0])));
              verticalSeries.data.forEach(([t]) => allX.push(isSclk ? Number(t) : toEpochMs(t)));
              const minX = Math.min(...allX);
              const maxX = Math.max(...allX);

              markLineSeries = {
                name: '__baseline__',
                type: 'line',
                data: [[minX, 0], [maxX + 1, 0]],
                showSymbol: false,
                lineStyle: { width: 0, color: 'transparent' },
                itemStyle: { opacity: 0 },
                tooltip: { show: false },
                markLine: {
                  symbol: ['none', 'none'],
                  lineStyle: { color: verticalSeries.color || '#FF0000', width: 2, type: 'dashed' },
                  label: {
                    show: true,
                    formatter: function(p) { return p.name; },
                    position: 'insideEndBottom',
                    rotate: 90,
                    fontSize: 10,
                    color: verticalSeries.color || '#FF0000',
                    fontWeight: 'bold'
                  },
                  data: verticalSeries.data.map(([t, label]) => ({
                    name: label,
                    xAxis: isSclk ? Number(t) : toEpochMs(t)
                  }))
                }
              };
            }

            const series = [];
            if (markLineSeries) series.push(markLineSeries);
            series.push(...lineSeries);

            const option = {
              animation: false,
              legend: { bottom: 0, type: 'scroll', orient: 'horizontal', data: legends },
              grid: { left: '8%', right: '8%', top: 40, bottom: 80 },
              xAxis: {
                type: 'time',
                axisLabel: {
                  formatter: function(v) {
                    if (isSclk) {
                      // For SCLK, show raw value with fractional precision
                      var n = Number(v);
                      var str = String(n);
                      var idx = str.indexOf('.');
                      return idx >= 0 ? n.toFixed(str.length - idx - 1) : String(n);
                    }
                    var d = new Date(v);
                    var pad = function(n, w) { return String(n).padStart(w || 2, '0'); };
                    return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
                  },
                  hideOverlap: true
                }
              },
              yAxis: { type: 'value' },
              series: series
            };

            const chart = echarts.init(container, null, { renderer: 'svg' });
            chart.setOption(option);
          } catch (e) {
            console.error('Chart init error:', e);
          }
        });
      });
      // Wait for charts to finish rendering
      await page.waitFor(5000);
    }

    const t3 = new Date();
    log.debug(`HTML page was loaded in ${(t3.getTime() - t2.getTime())/1000} seconds`);  

    const pdf_options = {
      format: 'Letter',
      margin: {
        top: '100px',
        bottom: '60px',
        left: '40px',
        right: '40px'
      },
      displayHeaderFooter: true,
      headerTemplate: final_header,
      footerTemplate: final_footer
    };
    pdf_buffer = await page.pdf(pdf_options);

    log.debug(`pdf_buffer: ${pdf_buffer.length} bytes`);

    const t4 = new Date();
    log.debug(`PDF was generated in ${(t4.getTime() - t3.getTime())/1000} seconds`);

    await browser.close();
    const t5 = new Date();
    log.debug(`Chromium was closed in ${(t5.getTime() - t4.getTime())/1000} seconds`);

    } catch (e) {
      log.error(`Error Generating PDF: ${util.inspect(e)}`);
    } finally {
      // See this github issue for more information on how to handle zombie process
      // https://github.com/puppeteer/puppeteer/issues/1825
      const pid = browser.process().pid
      log.error(`Killing the Chromium Process Id ${pid}`);
      try {
        process.kill(pid, 'SIGKILL');
      } catch (e) {
        log.debug(`Error Killing Chromium: ${util.inspect(e)}`);
      }
    }

  return pdf_buffer;
}

// ---------------------------------------------------------------------------
// Advanced Layout helpers for CUSTOM_SCRIPT
// ---------------------------------------------------------------------------

const VERIFICATION_INDICATORS = {
  'GREATER_THAN': '>',
  'LESS_THAN': '<',
  'GREATER_THAN_OR_EQUAL': '\u2265',
  'LESS_THAN_OR_EQUAL': '\u2264',
  'EQUAL': '=',
  'NOT_EQUAL': '\u2260',
  'RECORD': 'Record',
  'NOT_PRESENT': '\u220C',
  'CONTAINS': '\u220B',
  'INCLUSIVE_RANGE': '\u2264 x \u2264',
  'EXCLUSIVE_RANGE': '< x <',
};

function adv_get_field_value(fieldName, inputs, outputs) {
  const input = (inputs || []).find(i => i.name === fieldName);
  if (input) {
    if (input.type === 'VERIFICATION_COND' && input.value) {
      const parts = input.value.split(',').map(s => s.trim());
      const conditionKey = parts[0] || '';
      const value = parts[1] || '';
      const rangeFrom = parts[2] || '';
      const rangeTo = parts[3] || '';
      const indicator = VERIFICATION_INDICATORS[conditionKey] || conditionKey;
      if (conditionKey === 'INCLUSIVE_RANGE' || conditionKey === 'EXCLUSIVE_RANGE') {
        return `${rangeFrom} ${indicator} ${rangeTo}`;
      } else if (conditionKey === 'RECORD' || conditionKey === 'NOT_PRESENT') {
        return indicator;
      } else {
        return `${indicator} ${value}`;
      }
    }
    return (input.value !== undefined && input.value !== null) ? String(input.value) : '';
  }
  const output = (outputs || []).find(o => o.name === fieldName);
  if (output) {
    return (output.value !== undefined && output.value !== null) ? String(output.value) : '';
  }
  return '';
}

function adv_render_template(template, inputs, outputs) {
  if (!template) return '';
  return String(template).replace(/{([^}]+)}/g, (_, fieldExpr) => {
    const match = fieldExpr.match(/^([^\[\]]+)(?:\[(\d+)\])?$/);
    if (!match) return '';
    const fieldName = match[1];
    const indexStr = match[2];
    const value = adv_get_field_value(fieldName, inputs, outputs);
    if (indexStr !== undefined) {
      const index = parseInt(indexStr, 10);
      if (typeof value === 'string') {
        const parts = value.split(',').map(s => s.trim());
        return parts[index] !== undefined ? parts[index] : '';
      }
      return '';
    }
    return value;
  });
}

function adv_render_row_template(template, row) {
  if (!template) return '';
  return String(template).replace(/{([^}]+)}/g, (_, fieldName) => {
    return (row && row[fieldName] !== undefined && row[fieldName] !== null) ? String(row[fieldName]) : '';
  });
}

function adv_group_by_rows(items) {
  const layoutItems = Array.isArray(items) ? items : [];
  if (layoutItems.length === 0) return [];

  const groups = {};
  const normalized = layoutItems.map(item => {
    const layout = (item && item.layout) || {};
    return {
      ...item,
      layout: {
        row: layout.row || 1,
        column: layout.column || 1,
        width: layout.width || 12,
        height: layout.height || 1,
        align: layout.align || 'LEFT',
      }
    };
  });

  normalized.forEach(item => {
    const row = item.layout.row;
    if (!groups[row]) groups[row] = [];
    groups[row].push(item);
  });

  const allRows = normalized.map(item => item.layout.row);
  const minRow = Math.min(...allRows);
  const maxRow = Math.max(...allRows);

  for (let row = minRow; row <= maxRow; row++) {
    if (!groups[row]) groups[row] = [];
  }

  Object.keys(groups).forEach(rowKey => {
    const row = groups[rowKey];
    row.sort((a, b) => a.layout.column - b.layout.column);
    let lastEnd = 0;
    row.forEach(item => {
      const offset = Math.max(item.layout.column - (lastEnd + 1), 0);
      item._offset = offset;
      lastEnd = item.layout.column + item.layout.width - 1;
    });
  });

  return Array.from({ length: maxRow - minRow + 1 }, (_, i) => {
    const row = i + minRow;
    return groups[row] || [];
  });
}

async function adv_fetch_series_data(view_elems) {
  const fetchPromises = [];

  function collectSeriesFields(rows) {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (row.is_empty) continue;
      const fields = row.fields || [];
      for (const field of fields) {
        if (field.is_series && field.series_url) {
          fetchPromises.push({ field, url: field.series_url });
        }
      }
    }
  }

  function collectFromLayoutItems(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      collectSeriesFields(item.header_rows);
      collectSeriesFields(item.content_rows);
      if (item.result_segments) {
        for (const seg of item.result_segments) {
          if (seg.is_non_table) collectSeriesFields(seg.rows);
        }
      }
    }
  }

  for (const elem of view_elems) {
    if (!elem.props) continue;
    if (elem.props.advanced_layout_items) {
      collectFromLayoutItems(elem.props.advanced_layout_items);
    }
    if (elem.props.entries) {
      for (const entry of elem.props.entries) {
        if (entry.advanced_entry_layout_items) {
          collectFromLayoutItems(entry.advanced_entry_layout_items);
        }
      }
    }
  }

  // Run fetches in parallel but cap concurrency so we don't overwhelm the file
  // server (MinIO/nginx returns 500 under sudden bursts of concurrent requests).
  const SERIES_FETCH_CONCURRENCY = 2;
  console.log(`[series-fetch] starting: total=${fetchPromises.length} concurrency=${SERIES_FETCH_CONCURRENCY}`);
  const fetchStart = Date.now();
  let successCount = 0;
  let failCount = 0;
  let cursor = 0;
  async function worker(workerId) {
    while (cursor < fetchPromises.length) {
      const idx = cursor++;
      const item = fetchPromises[idx];
      const t0 = Date.now();
      console.log(`[series-fetch] w${workerId} #${idx + 1}/${fetchPromises.length} GET ${item.url}`);
      try {
        const response = await axios.get(item.url);
        const elapsed = Date.now() - t0;
        const bytes = typeof response.data === 'string'
          ? response.data.length
          : JSON.stringify(response.data).length;
        console.log(`[series-fetch] w${workerId} #${idx + 1} OK status=${response.status} bytes=${bytes} in ${elapsed}ms`);
        item.field.series_data = JSON.stringify(response.data);
        item.field.has_series_data = true;
        successCount++;
      } catch (err) {
        const elapsed = Date.now() - t0;
        const status = err.response && err.response.status;
        console.log(`[series-fetch] w${workerId} #${idx + 1} FAIL status=${status || 'n/a'} in ${elapsed}ms msg=${err.message}`);
        log.debug(`Failed to fetch series data from ${item.url}: ${err.message}`);
        item.field.has_series_data = false;
        failCount++;
      }
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(SERIES_FETCH_CONCURRENCY, fetchPromises.length); i++) {
    workers.push(worker(i));
  }
  await Promise.all(workers);
  console.log(`[series-fetch] done: ok=${successCount} fail=${failCount} total_time=${Date.now() - fetchStart}ms`);
}

function adv_build_output_array_rows(outputArray) {
  const cols = (outputArray && outputArray.outputs) ? outputArray.outputs : [];
  if (!cols.length) return [];
  const rowCount = Math.max(...cols.map(c => (c.values && c.values.length) || 0), 0);
  return Array.from({ length: rowCount }, (_, rowIdx) => {
    const rowObj = {};
    cols.forEach(col => {
      const val = (col.values && col.values[rowIdx] !== undefined) ? col.values[rowIdx] : '';
      rowObj[col.name] = val;
    });
    return rowObj;
  });
}

function adv_process_media_url(url) {
  if (!url) return '';
  let processed = url;
  if (processed.startsWith(config.ING_SERVER + '/file_server/')) {
    processed = processed.replace(config.ING_SERVER + '/file_server/', '/file_server/');
  }
  if (processed.startsWith('/file_server/')) {
    processed = processed.replace('/file_server/', config.FILE_SERVER_API_HOST + '/');
  } else if (!processed.startsWith('http://') && !processed.startsWith('https://') && !processed.startsWith('/')) {
    // Relative bucket path — prepend file server host
    processed = config.FILE_SERVER_API_HOST + '/' + processed;
  }
  return processed;
}

function adv_process_field(field, inputs, outputs) {
  const layout = field.layout || {};
  const widthPct = ((layout.width || 12) / 12 * 100).toFixed(2);
  const offsetPct = field._offset > 0 ? (field._offset / 12 * 100).toFixed(2) : 0;
  const align = (layout.align || 'LEFT').toLowerCase();

  let cellStyle = `display: inline-block; width: ${widthPct}%; vertical-align: top; text-align: ${align}; padding: 2px 4px; box-sizing: border-box;`;
  if (offsetPct > 0) {
    cellStyle += ` margin-left: ${offsetPct}%;`;
  }

  const processed = {
    cell_style: cellStyle,
    is_field: false,
    is_image: false,
    is_series: false,
    is_file: false,
    is_display: false,
    is_display_with_mouseover: false,
    is_icon_info: false,
    is_icon_status: false,
  };

  // Label
  if (field.label && field.label.label_content) {
    const labelAlign = (field.label.label_align || 'LEFT').toLowerCase();
    const loc = field.label.label_loc || 'TOP';
    processed.has_label_top = loc === 'TOP';
    processed.has_label_bottom = loc === 'BOTTOM';
    processed.has_label_left = loc === 'LEFT';
    processed.has_label_right = loc === 'RIGHT';
    processed.label_content = field.label.label_content;
    if (loc === 'LEFT') {
      processed.label_style = `font-weight: bold; margin-right: 6px;`;
    } else if (loc === 'RIGHT') {
      processed.label_style = `font-weight: bold; margin-left: 6px;`;
    } else {
      processed.label_style = `text-align: ${labelAlign}; font-weight: bold; margin-bottom: 3px;`;
    }
  }

  const fieldValue = adv_get_field_value(field.field_name, inputs, outputs);
  const output = (outputs || []).find(o => o.name === field.field_name);
  const input = (inputs || []).find(i => i.name === field.field_name);

  if (field.layout_type === 'FIELD' || field.layout_type === 'IMAGE' || field.layout_type === 'SERIES') {
    const outputType = output ? output.type : '';
    const isImage = field.layout_type === 'IMAGE' || outputType === 'IMAGE';
    const isSeries = field.layout_type === 'SERIES' || outputType === 'SERIES';
    const isFile = outputType === 'FILE';

    if (isImage) {
      processed.is_image = true;
      processed.image_url = adv_process_media_url(fieldValue);
    } else if (isSeries) {
      processed.is_series = true;
      processed.series_url = adv_process_media_url(fieldValue);
      processed.chart_id = 'chart_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
      processed.series_name = field.field_name || 'series';
    } else if (isFile) {
      processed.is_file = true;
      processed.file_url = adv_process_media_url(fieldValue);
    } else if ((field.field_name === 'flight_channel' || field.field_name === 'sim_channel') && fieldValue && fieldValue.includes(',')) {
      // Special case: flight_channel and sim_channel display comma-separated as "ID: X Name: Y"
      const parts = fieldValue.split(',').map(s => s.trim());
      processed.is_display = true;
      processed.rendered_html = `<b>ID:</b> ${parts[0] || ''} <b>Name:</b> ${parts[1] || ''}`;
    } else {
      processed.is_field = true;
      processed.field_value = fieldValue;
      if (input) {
        processed.field_name_display = input.name;
      }
    }
  } else if (field.layout_type === 'DISPLAY') {
    const template = field.template && field.template.template;
    processed.rendered_html = adv_render_template(template, inputs, outputs);
    if (field.mouseover && field.mouseover.mouseover_elements && field.mouseover.mouseover_elements.length > 0) {
      processed.is_display_with_mouseover = true;
      processed.mouseover_items = field.mouseover.mouseover_elements.map(el => {
        const label = el.display_name || el.field_name;
        const value = adv_get_field_value(el.field_name, inputs, outputs);
        return { label, value };
      });
    } else {
      processed.is_display = true;
    }
  } else if (field.layout_type === 'ICON' && field.icon_type === 'INFO') {
    processed.is_icon_info = true;
    if (field.mouseover && field.mouseover.mouseover_elements) {
      processed.mouseover_items = field.mouseover.mouseover_elements.map(el => {
        const label = el.display_name || el.field_name;
        const value = adv_get_field_value(el.field_name, inputs, outputs);
        return { label, value };
      });
    }
  } else if (field.layout_type === 'ICON' && field.icon_type === 'STATUS') {
    processed.is_icon_status = true;
  }

  return processed;
}

function adv_process_layout_rows(layoutItems, inputs, outputs) {
  const rows = adv_group_by_rows(layoutItems);
  return rows.map(rowFields => {
    if (rowFields.length === 0) {
      return { is_empty: true, fields: [] };
    }
    return {
      is_empty: false,
      fields: rowFields.map(field => adv_process_field(field, inputs, outputs))
    };
  });
}

function adv_get_result_segments(resultslayout, inputs, outputs, outputArray, entryOutputArray) {
  const items = Array.isArray(resultslayout) ? resultslayout : [];
  const segs = [];
  let buffer = [];

  for (const it of items) {
    if (it.layout_type === 'TABLE') {
      if (buffer.length) {
        segs.push({ is_table: false, is_non_table: true, rows: adv_process_layout_rows(buffer, inputs, outputs) });
        buffer = [];
      }

      const oaToUse = entryOutputArray || outputArray;
      const oaRows = adv_build_output_array_rows(oaToUse);
      const hasMouseover = it.mouseover && it.mouseover.mouseover_elements && it.mouseover.mouseover_elements.length > 0;

      const columns = (it.table_column || []).map(col => {
        const scale = hasMouseover ? 95 : 100;
        const pct = (col.width / 12 * scale).toFixed(2);
        return { column_label: col.column_label, width_style: `width: ${pct}%;` };
      });

      const tableRows = oaRows.map(row => {
        const cells = (it.table_column || []).map(col => {
          return { value: adv_render_row_template(col.template && col.template.template, row) };
        });
        let mouseover_items = [];
        if (hasMouseover) {
          mouseover_items = it.mouseover.mouseover_elements.map(el => {
            const label = el.display_name || el.field_name;
            const rawVal = row[el.field_name];
            const value = (rawVal !== undefined && rawVal !== null) ? String(rawVal) : adv_get_field_value(el.field_name, inputs, outputs);
            return { label, value };
          });
        }
        return { cells, mouseover_items, has_mouseover_items: mouseover_items.length > 0 };
      });

      const tableSeg = {
        is_table: true,
        is_non_table: false,
        has_table_mouseover: hasMouseover,
        columns: columns,
        table_rows: tableRows,
      };

      if (it.label && it.label.label_content) {
        const labelAlign = (it.label.label_align || 'LEFT').toLowerCase();
        tableSeg.has_label_top = it.label.label_loc === 'TOP';
        tableSeg.has_label_bottom = it.label.label_loc === 'BOTTOM';
        tableSeg.label_content = it.label.label_content;
        tableSeg.label_style = `text-align: ${labelAlign}; font-weight: bold; margin-bottom: 5px;`;
      }

      segs.push(tableSeg);
    } else {
      buffer.push(it);
    }
  }
  if (buffer.length) {
    segs.push({ is_table: false, is_non_table: true, rows: adv_process_layout_rows(buffer, inputs, outputs) });
  }
  return segs;
}

function adv_process_layout(layout, inputs, outputs, outputArray, entries, executed) {
  if (!Array.isArray(layout) || layout.length === 0) return [];

  return layout.map(layoutItem => {
    const isEntry = layoutItem.entry === 'TRUE';
    const item = {
      is_single_entry: !isEntry,
      is_multi_entry: isEntry,
    };

    if (!isEntry) {
      if (layoutItem.header && layoutItem.header.headerlayout && layoutItem.header.headerlayout.length > 0) {
        item.has_header = true;
        item.header_rows = adv_process_layout_rows(layoutItem.header.headerlayout, inputs, outputs);
      }
      if (layoutItem.content && layoutItem.content.contentlayout && layoutItem.content.contentlayout.length > 0) {
        item.has_content = true;
        item.content_rows = adv_process_layout_rows(layoutItem.content.contentlayout, inputs, outputs);
      }
      if (executed && layoutItem.results && layoutItem.results.resultslayout && layoutItem.results.resultslayout.length > 0) {
        item.has_results = true;
        item.result_segments = adv_get_result_segments(layoutItem.results.resultslayout, inputs, outputs, outputArray, null);
      }
    }

    return item;
  });
}

function adv_process_entry_layout(layout, entryInputs, entryOutputs, entryOutputArray, executed) {
  if (!Array.isArray(layout) || layout.length === 0) return [];

  return layout.filter(li => li.entry === 'TRUE').map(layoutItem => {
    const item = {};

    if (layoutItem.header && layoutItem.header.headerlayout && layoutItem.header.headerlayout.length > 0) {
      item.has_header = true;
      item.header_rows = adv_process_layout_rows(layoutItem.header.headerlayout, entryInputs, entryOutputs);
    }
    if (layoutItem.content && layoutItem.content.contentlayout && layoutItem.content.contentlayout.length > 0) {
      item.has_content = true;
      item.content_rows = adv_process_layout_rows(layoutItem.content.contentlayout, entryInputs, entryOutputs);
    }
    if (executed && layoutItem.results && layoutItem.results.resultslayout && layoutItem.results.resultslayout.length > 0) {
      item.has_results = true;
      item.result_segments = adv_get_result_segments(layoutItem.results.resultslayout, entryInputs, entryOutputs, null, entryOutputArray);
    }

    return item;
  });
}

// ---------------------------------------------------------------------------

function get_view_elements(mode, elements, tag_id_name_map, options) {
  const view_elems = [];
  const all_elements = [];
  const elems_map = {};
  
  for (const element of elements) {
    element.prev_run = null;
    all_elements.push(element);
    if (element.run_records && (element.run_records.length > 0)) {
      element.run_records.forEach((run_record, i) => {
        // prev_run is 1 based index
        run_record.prev_run = (i+1);
        all_elements.push(run_record);
      });
    }    
  }
  
  // construct elements map
  for (const element of all_elements) {
      elems_map[element.elem_id] = element;      
  }
  
  // find depth of nesting
  for (const element of all_elements) {
    let depth = 0;
    if (element.parent_id) {
      let parent = elems_map[element.parent_id];
      while (parent) {
        depth++;
        if (depth > 20) {
          // support up to 20 levels
          // avoid infinite loop when the parent/child relationship is not correct.
          break;
        }
        parent = elems_map[parent.parent_id];
      }     
    }
    element.depth = depth;
  }  
  
  // populate view element
  for (const element of all_elements) {
    let type_name =  element.step_type ? element.step_type : element.elem_type;
    let is_section = element.elem_type === 'SECTION';
    let is_step_like = element.elem_type === 'STEP' || element.elem_type === 'PROCEDURE_SECTION';
    let is_section_like = element.elem_type === 'SECTION' || element.elem_type === 'PROCEDURE_SECTION';
    let is_not_section_like = !is_section_like;
    
    element.conversations.forEach(conversation => {
      conversation.comments.forEach(comment => {comment.content = sanitize_html_str(update_image_src(comment.content))});
      conversation.resolved = conversation.status === 'RESOLVED';
      conversation.type_name = to_human_name(conversation.type);
      conversation.type_class = to_kebob_case(conversation.type);
      
      conversation.included = false;
      if (conversation.type === 'COMMENT') {
        conversation.included = options.comment;
      } else if (conversation.type === 'ACTIVITY_REPORT_COMMENT') {
        conversation.included = options.activity_report_comment;
      } else if (conversation.type === 'DATA_REVIEW_COMMENT') {
        conversation.included = options.data_review_comment;
      } else {
        log.warning(`Unrecognized conversation type: ${conversation.type}`);
      }
    });
    
    const tag_names = [];
    let hazardous = false;
    if (element.tag_ids) { 
      for (const tag_id of element.tag_ids) {
        if (tag_id_name_map.hasOwnProperty(tag_id)) {
          const tag_name = tag_id_name_map[tag_id];
          if (tag_name.toLowerCase() === 'hazardous' || tag_name.toLowerCase() === 'hazard') {
            hazardous = true;
          }
          tag_names.push(tag_id_name_map[tag_id]);
        } else {
          log.warning(`tag was not found in procedure. tag_id: ${tag_id}`);
        }
      }
    }
    
    let view_elem = {
      [type_name]: true,
      type_name: to_human_name(type_name),
      step_type_name: to_human_name(element.step_type),
      is_section: is_section,
      is_step_like: is_step_like,
      is_section_like: is_section_like,
      is_not_section_like: is_not_section_like,
      number: element.number,
      title: element.title,
      elem_id: element.elem_id,
      description: sanitize_html_str(update_image_src(element.description)),
      tag_names: tag_names,
      tag_names_str: tag_names.join(', '),
      hazardous: hazardous,
      props: {},
      entries: [],
      executed: element.executed === true ? true : false,
      conversations: element.conversations,
      prev_run: element.prev_run,
      depth: element.depth
    }
    
    if (mode === 'EXECUTION') {
      view_elem.execution = element.execution;
      if (element.execution && element.execution.meta_data && element.execution.meta_data.time_completed) {
        view_elem.time_completed = to_utc_doy(element.execution.meta_data.time_completed);
      }
      if (element.execution && element.execution.meta_data && element.execution.meta_data.test_conductor) {
        view_elem.test_conductor = element.execution.meta_data.test_conductor;
      }      
      
      if (element.execution && element.execution.meta_data && element.execution.meta_data.status == 'ERROR') {
        view_elem.message = element.execution.meta_data.error.message;
        view_elem.details = element.execution.meta_data.error.details;
      }      
      
      if (element.procedure_modification && (Object.keys(element.procedure_modification).length > 0)) {
        view_elem.procedure_modification = element.procedure_modification;
      } else if (element.procedure_modification_status === 'DELETED') {
        // procedure_modification is not populated when an element is DELETED.
        // This is a special logic to handle this idiosyncracy.
        view_elem.procedure_modification = {
          "justification": {
            "time_updated": "",
            "user_name": "",
            "modification_type": "REDLINE",
            "content": ""
          },
          "approval": {
            "content": "",
            "status": "PENDING",
            "time_updated": "",
            "user_name": ""
          },
        }
      }
      
      if (element.procedure_modification_status === 'DELETED') {
        view_elem.DELETED = true;
      }
      
      if (!view_elem.is_section) {
        if (element.procedure_title) {
          view_elem.procedure_title = element.procedure_title;
        }      
        if (element.run_for_score === true) {
          view_elem.run_for_record = true;
        }        
      }
    } 
    
    // step_input is for input values
    let step_input = mode === 'EXECUTION' ? element.execution_user_input : element.authoring_user_input;
    // step_data is for results
    let step_data = element.authoring_user_input;
    
    // For execution
    if (mode === 'EXECUTION') {
      if (element.executed === true && element.execution.results) {
        step_data = element.execution.results;
      } else {
        step_data = element.execution_user_input;
      }
    }

    if (element.step_type === 'MANUAL_INPUT') {
      view_elem.props = step_data;
      if (view_elem.props.entries) {
        view_elem.props.entries.forEach(entry => {
          entry.type = capitalize_first_chars(entry.type);
          entry.condition = get_verification_expression(entry.verify_on, entry.verification_condition, entry.verification_values);
          entry.actual_value = get_actual_value(entry);
        });        
      }
    } else if (element.step_type === 'MANUAL_EIP') {
      view_elem.props = step_data;
      if (view_elem.props.entries) {
        step_data.entries.forEach(entry => {
          entry.condition = get_range_expression('MEASURED', entry.min_value, entry.max_value, entry.unit);
          entry.actual_value = get_actual_value(entry);
          entry.unit = get_unit_expression(entry.unit);
          entry.measured_unit = get_unit_expression(entry.measured_unit);
        });      
      }
    } else if (element.step_type == 'ENVIRONMENT_MANUAL') {
      let temperature = step_data.temperature;
      if (step_data.temperature && step_data.temperature.verify_on && step_data.temperature.verification_condition) {
        temperature.condition = get_verification_expression(step_data.temperature.verify_on, 
          step_data.temperature.verification_condition, step_data.temperature.verification_values);
        temperature.actual_value = get_actual_value(step_data.temperature);
        temperature.verification_status = step_data.temperature.verification_status
      }

      let humidity = step_data.humidity;
      if (step_data.humidity && step_data.humidity.verify_on && step_data.humidity.verification_condition) {
        humidity.condition = get_verification_expression(step_data.humidity.verify_on, 
          step_data.humidity.verification_condition, step_data.humidity.verification_values);
        humidity.actual_value = get_actual_value(step_data.humidity);
        humidity.verification_status = step_data.humidity.verification_status     
      }
      
      view_elem.props = {
        'temperature': temperature,
        'humidity': humidity
      };
    } else if (element.step_type == 'WAIT') {
      view_elem.props = {
        'wait': step_data.wait_type === 'DURATION' ? 
          `Wait for ${step_data.time_value} seconds` : `Wait until ${step_data.time_value}`,
      }
    } else if (element.step_type === 'VENUE_CONFIG_MANUAL') {
      view_elem.props = {
        'fsw_version': step_data.fsw_version,
        'sse_version': step_data.sse_version,
        'fsw_dictionary': step_data.fsw_dictionary,
        'sse_dictionary': step_data.sse_dictionary,
        'gds_version': step_data.gds_version,                       
      };  
    } else if (element.step_type === 'MANUAL_VERIFICATION') {
      view_elem.props = step_data;
      view_elem.props.verification_text = sanitize_html_str(update_image_src(step_data.verification_text));
    } else if (element.step_type === 'TIME_REFERENCE') {
      view_elem.props = step_data;
    } else if (element.step_type === 'GDS_MANUAL') {      
      view_elem.props = step_data;
    } else if (element.step_type === 'QUERY_EVR') {
      view_elem.props = step_data;
      view_elem.props.data_path = step_input.data_path;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.end_time = step_input.end_time;
      view_elem.props.duration = step_input.duration;
      view_elem.props.time_type = step_input.time_type;
      view_elem.props.timeout = step_input.timeout;
      
      // Query EVR supports only one EVR. But treat this as single element entry
      // so that the step looks similar to other steps such as Wait EVR
      view_elem.props.entries = [{
        'evr_name': step_data.evr_name,
        'evr_id': step_data.evr_id,
        'evr_type': step_data.evr_type,
        'evr_level': step_data.evr_level,
        'message_filter': step_data.message_filter,
        'total_count': step_data.total_count,
        'condition': get_verification_expression('VALUE', 
          step_data.verification_condition, [step_data.verification_value]),
      }];
      
      if (view_elem.executed) {
        view_elem.props.entries[0]['verification_status'] = view_elem.props['verification_status'];
        view_elem.props.entries[0]['evr_data'] = view_elem.props['evr_data'];
      }
    } else if (element.step_type === 'WAIT_EVR') {
      view_elem.props = step_data;
      view_elem.props.data_path = step_input.data_path;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.lookback = step_input.lookback;
      view_elem.props.timeout = step_input.timeout;      

      view_elem.props.entries.forEach(entry => {  
        entry.condition = to_human_name(entry.verification_condition);
      });
    } else if (element.step_type === 'VERIFY_EHA') {
      view_elem.props = step_data;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.lookback = step_input.lookback;
      view_elem.props.timeout = step_input.timeout;
      
      view_elem.props.entries.forEach(entry => {
        entry.condition = get_verification_expression(entry.verify_on, 
          entry.verification_condition, entry.verification_values);
        entry.display_value = get_eha_display_value(entry.verify_on, entry.dn_eu, entry.dn, entry.eu, entry.actual_value);
      });
    } else if (element.step_type === 'WAIT_EHA') {
      view_elem.props = step_data;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.lookback = step_input.lookback;
      view_elem.props.timeout = step_input.timeout;
      
      view_elem.props.entries.forEach(entry => {
        entry.condition = get_verification_expression(entry.verify_on, 
          entry.verification_condition, entry.verification_values);
        entry.display_value = get_eha_display_value(entry.verify_on, entry.dn_eu, entry.dn, entry.eu, entry.actual_value);
      });
    } else if (element.step_type === 'BUS_1553') {
      view_elem.props = step_data;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.lookback = step_input.lookback;
      view_elem.props.timeout = step_input.timeout;
      view_elem.props.time_type = step_input.time_type;
      view_elem.props.verify_wait = step_input.verify_wait;
      
      view_elem.props.entries.forEach(entry => {
        entry.condition = get_verification_expression(entry.verify_on, 
          entry.verification_condition, entry.verification_values);
      });
    } else if (element.step_type === 'LIST_DATA_PRODUCTS') {
      view_elem.props = step_data;
      view_elem.props.data_path = step_input.data_path;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.end_time = step_input.end_time;
      view_elem.props.duration = step_input.duration;
      view_elem.props.time_type = step_input.time_type;
      view_elem.props.timeout = step_input.timeout;     
      
      view_elem.props.entries.forEach(entry => {
        entry.condition = get_verification_expression('VALUE', 
          entry.verification_condition, [entry.verification_value]);
      });
    } else if (element.step_type === 'WAIT_DATA_PRODUCTS') {
      view_elem.props = step_data;
      view_elem.props.data_path = step_input.data_path;
      view_elem.props.start_time = step_input.start_time;
      view_elem.props.lookback = step_input.lookback;
      view_elem.props.timeout = step_input.timeout;
      
      view_elem.props.entries.forEach(entry => {
        entry.condition = get_verification_expression('VALUE', 
          entry.verification_condition, [entry.verification_value]);
      });
    } else if (element.step_type === 'CMD') {
      view_elem.props = step_data;
    } else if (element.step_type === 'CMD_SSE') {
      view_elem.props = step_data;
    } else if (element.step_type === 'CMD_FILE') {
      view_elem.props = step_data;
    } else if (element.step_type === 'CMD_SCMF') {
      view_elem.props = step_data;
    } else if (element.step_type === 'CUSTOM_SCRIPT') {    
      // copy input values to results when CS step errored since the results may not have the input values.
      if (element.execution && element.execution.meta_data && element.execution.meta_data.status === 'ERROR') {
        const execution_user_input = element.execution_user_input;
        for (const [name, value] of Object.entries(execution_user_input)) {
          if (name === 'inputs') {
            step_data.inputs = value;
          } else if (name === 'entries') {
            if (step_data.entries) {
              for (const [i, entry] of execution_user_input.entries.entries()) {
                if (i < step_data.entries.length) {
                  step_data.entries[i].display_field = entry.display_field;
                  step_data.entries[i].entry_inputs = entry.entry_inputs;
                } else {
                  step_data.entries.push(entry);
                }
              }
            } else {
              step_data.entries = value;
            }
          } else if (name === 'outputs') {
            // keep outputs
          } else if (name === 'output_array') {
            // keep output_array
          } else {
            step_data[name] = value;
          }
        }
      }      

      view_elem.props = step_data;
      if (step_data.output_array && step_data.output_array.outputs && (step_data.output_array.outputs.length > 0)) {
        step_data.output_array.outputs.forEach((output) => {
          output.show_in_pdf = output.visible === "YES";
        });  
                
        const rows = [];
        const num_cols = step_data.output_array.outputs.length;
        const num_rows = step_data.output_array.outputs[0].values ? step_data.output_array.outputs[0].values.length : 0;
        for (let i = 0; i < num_rows; i++) {
          let row = [];
          rows[i] = row;
          for (let j = 0; j < num_cols; j++) {
            if (step_data.output_array.outputs[j].show_in_pdf) {
              row.push(step_data.output_array.outputs[j].values[i]);
            }
          }
        }
        step_data.output_array.rows = rows;
      }
      if (step_data.entries) {
        step_data.entries.forEach((entry) => {
          
          const display_field = entry.display_field ? entry.display_field : '';          
          if (entry.entry_outputs) {
            entry.entry_outputs.forEach((entry_output) => {
              entry_output.show_in_pdf = display_field === '' || display_field === entry_output.name;
            });
          }
          
          if (entry.entry_output_array && entry.entry_output_array.outputs && (entry.entry_output_array.outputs.length > 0)) {
            entry.entry_output_array.outputs.forEach((output) => {
              output.show_in_pdf = output.visible === "YES";
            });            
            
            const rows = [];
            const num_cols = entry.entry_output_array.outputs.length;
            const num_rows = entry.entry_output_array.outputs[0].values ? entry.entry_output_array.outputs[0].values.length : 0;
            for (let i = 0; i < num_rows; i++) {
              let row = [];
              rows[i] = row;
              for (let j = 0; j < num_cols; j++) {
                if (entry.entry_output_array.outputs[j].show_in_pdf) {
                  row.push(entry.entry_output_array.outputs[j].values[i]);
                }
              }
            }
            entry.entry_output_array.rows = rows;
          }          
        });
      }

      // Advanced Layout processing
      const layout = step_input.layout;
      if (Array.isArray(layout) && layout.length > 0) {
        view_elem.props.is_advanced_layout = true;
        view_elem.props.advanced_layout_items = adv_process_layout(
          layout,
          step_data.inputs || [],
          step_data.outputs || [],
          step_data.output_array,
          step_data.entries || [],
          view_elem.executed
        );
        // Process entries with advanced layout
        if (step_data.entries) {
          step_data.entries.forEach((entry) => {
            entry.has_advanced_entry_layout = true;
            entry.advanced_entry_layout_items = adv_process_entry_layout(
              layout,
              entry.entry_inputs || [],
              entry.entry_outputs || [],
              entry.entry_output_array,
              view_elem.executed
            );
          });
        }
      } else {
        view_elem.props.is_old_layout = true;
      }
    } else if (element.step_type === 'VERIFICATION_ITEM') {      
      view_elem.props = step_data;
    } else if (element.step_type === 'VERIFICATION_ITEM_STATUS') {      
      if (step_data.steps) {
        step_data.steps.forEach(step => {
          if (step.status === 'NONE') {
            step.status = '';
          }
        });
      }
      view_elem.props = step_data;     
    } else if (element.step_type === 'VENUE_CONFIG_GET') {
      view_elem.props = step_data;
      view_elem.props.get_all = step_input.get_all;
    } else if (element.step_type === 'VENUE_CONFIG_UPDATE') {      
      view_elem.props = step_data;
    } else if (element.step_type === 'VENUE_CONFIG_CHECK') {
      view_elem.props = step_data;
      view_elem.props.entries.forEach(entry => entry['condition'] = get_verification_expression('VALUE', 
        entry.verification_condition, [entry.verification_value]));
    } else if (element.elem_type === 'PROCEDURE_SECTION') {
      view_elem.props = step_data;
      view_elem.props.child_execution_id = element.child_execution_id;
      const selected_tag_names = [];
      if (step_data.tag_selections) {
        for (const tag_selection of step_data.tag_selections) {
          if (tag_selection.selected) {
            selected_tag_names.push(tag_selection.name);
          }
        }
      }
      view_elem.props.selected_tag_names = selected_tag_names;
    }
    
    view_elems.push(view_elem);
  }
  
  return view_elems;
}

async function get_procedure_info(core_api_url, procedure_id, headers) {
  let url = `${core_api_url}procedures/${procedure_id}`;
  log.debug(`GET url: ${url}`);
  
  try {
    let response = await axios.get(url, {headers: headers});
    return response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }
}

async function get_version_info(core_api_url, procedure_id, version, headers) {
  let url = `${core_api_url}procedures/${procedure_id}/versions/${version}`;
  try {
    let response = await axios.get(url, {headers: headers});
    return response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }
}

module.exports.procedure_html = async function procedure_html(ingenium_server, core_api_url, procedure_id, version, options, authorization_header) {
  const headers = {Authorization: authorization_header};
  const params = {limit: 100000};
  
  let procedure_versions = [];
  let elements = [];
  
  let user_name = '';
  try {
    user_name = funcs.parse_username(authorization_header);
  } catch (err) {
    log.warning(`failed to get user_name. err: ${util.inspect(err)}`);    
  }  
  
  let procedure_info = null;
  try {
    procedure_info = await get_procedure_info(core_api_url, procedure_id, headers);
  } catch (err) {
    return Promise.reject(err);
  }
  
  if (procedure_info === null) {
    const msg = `procedure was not found. procedure_id: ${procedure_id}`;
    log.error(msg);
    return Promise.reject(msg);
  }  

  if (procedure_info.labels) {
    procedure_info.label_names = procedure_info.labels.map(label => label.name);
    procedure_info.labels_str = procedure_info.label_names.join(', ');
  }
  
  try {
    let url = `${core_api_url}procedures/${procedure_id}/versions`;
    let response = await axios.get(url, {headers: headers, params: params});
    procedure_versions = response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }
  
  try {
    let url = `${core_api_url}procedures/${procedure_id}/versions/${version}/elements`;
    let response = await axios.get(url, {headers: headers, params: params});
    elements = response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }
  
  let procedure_version = null;
  for (let i=0; i < procedure_versions.length; i++) {
    if (procedure_versions[i].version === version) {
      procedure_version = procedure_versions[i];   
      break;
    }
  }
  
  if (procedure_version === null) {
    const msg = `procedure_version was not found. procedure_id: ${procedure_id} version: ${version}`;
    log.error(msg);
    return Promise.reject(msg);
  }
  
  // remove the working version  
  for (let i=0; i < procedure_versions.length; i++) {
    if (procedure_versions[i].version === 0) {
      procedure_versions.splice(i, 1); 
      break;
    }
  }  

  const tag_id_name_map = {};
  if (procedure_version.tags) {
    procedure_version.tag_names = procedure_version.tags.map(tag => tag.name);
    procedure_version.tag_names_str = procedure_version.tag_names.join(', ');
        
    for (const tag of procedure_version.tags) {
      tag_id_name_map[tag.tag_id] = tag.name;
    }
  } else {
    procedure_version.tag_names = [];
    procedure_version.tag_names_str = '';
  }

  const view_elems = get_view_elements('PROCEDURE', elements, tag_id_name_map, options);
  
  const proc_data = {
    'PROCEDURE': true,
    'procedure_info': procedure_info,
    'procedure_version': procedure_version,
    'procedure_versions': procedure_versions,
    'version': version,
    'url': `${ingenium_server}/authoring/${procedure_id}/${version}`,
    'pdf_date': new Date(),
    'elements': view_elems
  };
  
  let log_entry = {
    'user_name': user_name,
    'service': 'report_server',
    'procedure_id': procedure_id,
    'version': version
  };
  log.debug('Generate HTML for procedure', log_entry);  
  
  const template_stream = fs.readFileSync(path.join(__dirname, 'procedure.mustache'));
  const template = template_stream.toString();
  
  const html_content = mustache.render(template, proc_data);
  
  const now = new Date();
  
  const elapsed_secs = (new Date() - now) / 1000;
  
  log.debug(`Generated HTML in ${elapsed_secs} seconds`);

  return {html_content, procedure_info, procedure_version};

}

module.exports.execution_html = async function execution_html(ingenium_server, core_api_url, execution_id, options, authorization_header) {
  const headers = {Authorization: authorization_header};
  const params = {limit: 100000};
  
  let elements = [];
  let used_procedures = [];  
  let execution_info = null;
  let user_name = '';
  try {
    user_name = funcs.parse_username(authorization_header);
  } catch (err) {
    log.warning(`failed to get user_name. err: ${util.inspect(err)}`);    
  }

  try {
    let url = `${core_api_url}executions/${execution_id}`;
    log.debug(`execution_pdf url: ${url}`);
    let response = await axios.get(url, {headers: headers});
    execution_info = response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }
  
  try {
    let url = `${core_api_url}executions/${execution_id}/elements`;
    let response = await axios.get(url, {headers: headers, params: params});
    elements = response.data;
  } catch (err) {
    return Promise.reject(funcs.transform_axios_error(err));
  }

  const version_status_map = {};
  for (const element of elements) {
    if (element.elem_type === 'PROCEDURE_SECTION') {
      if (element.imported) {
        const used_procedure = {
          'procedure_id': element.execution_user_input.reference_procedure_id || '',
          'title': element.execution_user_input.reference_procedure_title || '',
          'version': element.execution_user_input.reference_procedure_version || 0,
          'institutional_id': element.execution_user_input.reference_procedure_institutional_id || '',
          'institutional_release_id': element.execution_user_input.reference_procedure_institutional_release_id || '',
          'run_for_record': element.execution_user_input.run_for_score ? 'Yes' : 'No', 
        }

        const version_key = `${used_procedure.procedure_id}:${used_procedure.version}`;
        if (version_status_map.hasOwnProperty(version_key)) {
          used_procedure.version_status = version_status_map[version_key];
        } else {
          try {
            const version_url = `${core_api_url}procedures/${used_procedure.procedure_id}/versions/${used_procedure.version}`;
            log.info(`version_url: ${version_url}`);
            const response = await axios.get(version_url, {headers: headers});
            const version_info = response.data;
            version_status_map[version_key] = version_info.status;
            used_procedure.version_status = version_status_map[version_key];
          } catch (err) {
            return Promise.reject(funcs.transform_axios_error(err));
          }
        }

        used_procedures.push(used_procedure);
      }
    }
  }
  
  if (execution_info.time_started.length > 0 && execution_info.time_completed.length > 0) {
    execution_info.duration = time_diff(execution_info.time_started, execution_info.time_completed);
  }
  
  if (options.activity_report_comment) {
    execution_info.activity_report_content = 
      sanitize_html_str(update_image_src(execution_info.activity_report_content));
  } else {
    execution_info.activity_report_content = '';
  }
  
  if (options.data_review_comment) {
    execution_info.data_review_content = sanitize_html_str(update_image_src(execution_info.data_review_content));
  } else {
    execution_info.data_review_content = '';
  }

  execution_info.status = change_as_run_status(execution_info.status)

  for (const transition of execution_info.transitions) {
    transition.from_status = change_as_run_status(transition.from_status);
    transition.to_status = change_as_run_status(transition.to_status);
  }
  
  const tag_id_name_map = {};
  for (const element of elements) {
    if (element.elem_type === 'PROCEDURE_SECTION') {
      const execution_user_input = element.execution_user_input;
      if (execution_user_input.tag_selections) {
        for (const tag_selection of execution_user_input.tag_selections) {
          tag_id_name_map[tag_selection.tag_id] = tag_selection.name;
        }
      }
    }
  }
    
  // console.log('elements', elements.length);
  // console.log(JSON.stringify(elements, 0, 2));
  
  const view_elems = get_view_elements('EXECUTION', elements, tag_id_name_map, options);
  
  // Fetch series.json data for all chart fields
  await adv_fetch_series_data(view_elems);
    
  const proc_data = {
    'EXECUTION': true,
    'execution_info': execution_info,
    'url': `${ingenium_server}/execute/as_run/${execution_id}`,
    'parent_execution_url': execution_info.parent_execution_id ? `${ingenium_server}/execute/as_run/${execution_info.parent_execution_id}`: '',
    'pdf_date': new Date(),
    'elements': view_elems,
    'used_procedures': used_procedures
  };
  
  const template_stream = fs.readFileSync(path.join(__dirname, 'procedure.mustache'));
  const template = template_stream.toString();

  let log_entry = {
    'user_name': user_name,
    'service': 'report_server',
    'execution_id': execution_id
  };
  log.debug('Generate HTML for execution', log_entry);
  
  const now = new Date();
  const html_content = mustache.render(template, proc_data);
  const elapsed_secs = (new Date() - now) / 1000;
  
  log.debug(`Generated HTML in ${elapsed_secs} seconds`);

  return html_content
}

module.exports.procedure_pdf = async function procedure_pdf(ingenium_server, core_api_url, procedure_id, version, options, authorization_header) {
  
  let {html_content, procedure_info, procedure_version} = await module.exports.procedure_html(ingenium_server, core_api_url, procedure_id, version, options, authorization_header);

  const time_versioned = procedure_version.time_versioned ? procedure_version.time_versioned : 'N/A';
  const pbat_info = procedure_info.institutional_id.trim() === '' ?  
    'PBAT#: N/A' : (`P#: ${procedure_info.institutional_id}` + 
    (procedure_version.institutional_release_id.trim() === '' ? '' : ` (Release: ${procedure_version.institutional_release_id})`));
  const pdf_header = `<div style="width: 100%"><p style="${STYLE_STR}">${procedure_id} (Version: ${version} Date: ${time_versioned}) &nbsp; &nbsp; &nbsp;${pbat_info}</p></div>`;
  
  try {
    const time_number = (new Date()).getTime();
    const file_stem_path = path.join(config.OUTPUT_DIR, `${procedure_id}-v${version}-${time_number}`);
    const pdf_buffer = await save_files(file_stem_path, html_content, pdf_header);
    return pdf_buffer    
  } catch (err) {
    log.error(`Failed to generate PDF. procedure_id ${procedure_id} version: ${version} error: ${util.inspect(err)}`);
    return Promise.reject({
      message: err.message
    });
  }

}

module.exports.execution_pdf = async function execution_pdf(ingenium_server, core_api_url, execution_id, options, authorization_header) {
    
  let html_content = await module.exports.execution_html(ingenium_server, core_api_url, execution_id, options, authorization_header);
  
  const pdf_header = `<div style="width: 100%"><p style="${STYLE_STR}">As Run ID: ${execution_id}</p></div>`;
  try {
    const time_number = (new Date()).getTime();
    const file_stem_path = path.join(config.OUTPUT_DIR, `${execution_id}-${time_number}`);
    const pdf_buffer = await save_files(file_stem_path, html_content, pdf_header);
    return pdf_buffer;
  } catch (err) {
    log.error(`Failed to generate PDF. execution_id: ${execution_id} error: ${util.inspect(err)}`);
    return Promise.reject({
      message: err.message
    });
  }

}

async function save_files(file_stem_path, html_content, pdf_header) {
  const html_path = `${file_stem_path}.html`;
  const pdf_path = `${file_stem_path}.pdf`;
  
  const checked = check_output_dir();
  
  if (checked) {
    fs.writeFile(html_path, html_content, 'utf-8', (err) => {
      if (err) {
        log.warning(`Saving HTML file failed: ${util.inspect(err)}`);          
      } else {
        log.debug(`Saved HTML file as: ${html_path}`);          
      }
    });    
  }
 
  const pdf_buffer = await module.exports.to_pdf(html_content, pdf_header);

  if (checked) {
    const timestamp = (new Date()).getTime();
    log.debug(`Save PDF file as: ${pdf_path}`);
    fs.writeFile(pdf_path, pdf_buffer, (err) => {
      if (err) {
        log.warning(`Saving PDF file failed: ${util.inspect(err)}`);          
      } else {
        log.debug(`Saved PDF file as: ${pdf_path}`);          
      }
    });      
  }

  return pdf_buffer;
}

module.exports.logon = async function logon(ingenium_server) {
  const {username, password} = await inquirer.prompt([
    {name: 'username', message: 'Username:', type: 'input'}, 
    {name: 'password', message: 'Password:', type: 'password'}
  ]);
  
  const login_url = `${ingenium_server}/auth_server/api/v2/login`;
  
  console.log(`login_url: ${login_url}`);

  const options = {auth: {username: username, password: password}};
  
  let response = await axios.get(login_url, options);
  
  const access_token = response.data.access_token;
  
  const authorization_header = `Bearer ${access_token}`;
  return authorization_header;
}

function check_output_dir() {
  if (!fs.existsSync(config.OUTPUT_DIR)) {
    log.warning(`ouput directory does not exist: ${config.OUTPUT_DIR}`);
    return false;
  }

  const files = fs.readdirSync(config.OUTPUT_DIR);
  // latest first
  files.sort(function(a, b) {
    return fs.statSync(path.join(config.OUTPUT_DIR, b)).mtime.getTime() - 
           fs.statSync(path.join(config.OUTPUT_DIR, a)).mtime.getTime();
  });
  
  // log.debug(JSON.stringify(files, 0, 2));
  
  // keep only 20 PDF files
  for (let i=20; i < files.length; i++) {
    let file_path = path.join(config.OUTPUT_DIR, files[i]);
    log.debug(`Delete old PDF file: ${file_path}`);    
    fs.unlinkSync(file_path);
  }
  return true;
}




