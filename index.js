const fs = require('fs')
const http = require('https')
const uuid = require('node-uuid')
const icalendar = require('icalendar')

const tranformSubject = (subject) => {
  switch (subject) {
    case 'grey':
      return "Graue Tonne"
    case 'green':
      return "Grüne Tonne"
    case 'blue':
      return "Blaue Tonne"
    case 'yellow':
      return "Gelbe Tonne"
    case 'brown':
      return "Braune Tonne"      
    case 'wertstoff':
      return "Wertstoff Tonne"
    default:
      return subject
  }
}

const checkForError = (statusCode, contentType) => {
    if (statusCode !== 200) {
    return new Error(`Request Failed.\n` + `Status Code: ${statusCode}`)
  } else if (!/^application\/json/.test(contentType)) {
    return new Error(`Invalid content-type.\n` + `Expected application/json but received ${contentType}`)
  }
  return false
}

const REQUEST_TIMEOUT_MS = 15000
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024

const validateInput = (input) => {
  const street = input.street
  const buildingNumber = String(input.buildingNumber == null ? '' : input.buildingNumber)
  const buildingNumberAddition = input.buildingNumberAddition
  const year = input.year
  const plz = input.plz
  const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max
  if (!text(street, 100)) return 'Ungültiger Straßenname'
  if (!/^\d{1,5}$/.test(buildingNumber.trim())) return 'Ungültige Hausnummer'
  if (buildingNumberAddition && !/^[A-Za-z0-9 -]{1,10}$/.test(buildingNumberAddition)) return 'Ungültiger Hausnummernzusatz'
  if (!/^\d{5}$/.test(String(plz).trim())) return 'Ungültige Postleitzahl (5 Ziffern erwartet)'
  const y = Number(String(year).trim())
  if (!Number.isInteger(y) || y < 2000 || y > 2100) return 'Ungültiges Jahr (2000-2100 erwartet)'
  return null
}

// Calls cb exactly once, no matter how the request ends
const getJson = (url, params, cb) => {
  let done = false
  const finish = (err, data) => {
    if (done) return
    done = true
    cb(err, data)
  }
  const endpoint = `${url}?${new URLSearchParams(params).toString()}`
  const req = http.get(endpoint, (res) => {
    const error = checkForError(res.statusCode, res.headers['content-type'])
    if (error) {
      res.resume()
      return finish(error, null)
    }
    res.setEncoding('utf8')
    let rawData = ''
    res.on('data', (chunk) => {
      rawData += chunk
      if (rawData.length > MAX_RESPONSE_BYTES) {
        req.destroy(new Error('Response too large'))
      }
    })
    res.on('end', () => {
      try {
        finish(null, JSON.parse(rawData))
      } catch (e) {
        finish(e, null)
      }
    })
    res.on('error', (e) => finish(e, null))
  })
  req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error('Request timed out')))
  req.on('error', (e) => finish(e, null))
}

const getStreetCode = (street_name, building_number, building_number_addition, plz, cb) => {
  getJson('https://www.awbkoeln.de/api/streets', {
    street_name,
    building_number,
    building_number_addition: building_number_addition || '',
    form: 'json'
  }, (err, parsed) => {
    if (err) return cb(err, null)
    const items = parsed && Array.isArray(parsed.data) ? parsed.data : []
    const match = items.find((item) => item.zipcode == plz)
    if (!match) return cb(new Error('Keine passende Adresse bei der AWB Köln gefunden'), null)
    cb(null, match)
  })
}

const getCollectionEvents = (street_code, building_number, building_number_addition, year, cb) => {
  getJson('https://www.awbkoeln.de/api/calendar', {
    building_number,
    street_code,
    start_year: year,
    end_year: year,
    start_month: 1,
    end_month: 12,
    building_number_addition: building_number_addition || '',
    form: 'json'
  }, (err, parsed) => {
    if (err) return cb(err, null)
    try {
      const ical = new icalendar.iCalendar()
      parsed.data.forEach((item) => {
        const event = new icalendar.VEvent(uuid.v4())
        event.setSummary(tranformSubject(item.type))
        event.setDate(new Date(item.year, item.month - 1, item.day, 6, 0, 0), 60 * 60)
        ical.addComponent(event)
      })
      cb(null, ical.toString())
    } catch (e) {
      cb(e, null)
    }
  })
}

module.exports = (street, building_number, year, plz, building_number_addition, cb) => {
  if (!cb && typeof building_number_addition === 'function') {
    cb = building_number_addition
    building_number_addition = ''
  }
  const invalid = validateInput({
    street,
    buildingNumber: building_number,
    year,
    plz,
    buildingNumberAddition: building_number_addition
  })
  if (invalid) return cb(new Error(invalid), null)
  building_number = String(building_number).trim()
  getStreetCode(street.trim(), building_number, (building_number_addition || '').trim(), String(plz).trim(), (err, data) => {
    if (err) return cb(err, null)
    getCollectionEvents(data.street_code, data.building_number, (building_number_addition || '').trim(), String(year).trim(), cb)
  })
}
